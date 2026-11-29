//! Streaming windowed-sinc resampler to 16 kHz, polyphase over the exact
//! rational ratio. Output frame `n` sits at input time `n * in_rate /
//! out_rate` with no added delay, so a stream's 16 kHz frame index keeps the
//! same clock position as its device frames.

use std::f64::consts::PI;

const ZERO_CROSSINGS: f64 = 16.0;
const ROLLOFF: f64 = 0.9;

pub struct Resampler {
    in_rate: u64,
    out_rate: u64,
    /// Coefficients per phase, each `2 * half + 1` taps.
    phases: Vec<Vec<f32>>,
    half: i64,
    /// Input samples from absolute index `buf_start` on. Indices below 0 are
    /// silence, so the buffer starts with `half` zeros at `-half`.
    buf: Vec<f32>,
    buf_start: i64,
    in_count: u64,
    next_out: u64,
}

fn gcd(a: u64, b: u64) -> u64 {
    if b == 0 {
        a
    } else {
        gcd(b, a % b)
    }
}

fn sinc(x: f64) -> f64 {
    if x.abs() < 1e-12 {
        1.0
    } else {
        (PI * x).sin() / (PI * x)
    }
}

fn blackman(u: f64) -> f64 {
    // u in [-1, 1]
    0.42 + 0.5 * (PI * u).cos() + 0.08 * (2.0 * PI * u).cos()
}

impl Resampler {
    pub fn new(in_rate: u32, out_rate: u32) -> Self {
        let (i, o) = (in_rate.max(1) as u64, out_rate.max(1) as u64);
        if i == o {
            return Self { in_rate: i, out_rate: o, phases: Vec::new(), half: 0, buf: Vec::new(), buf_start: 0, in_count: 0, next_out: 0 };
        }
        // Cutoff in cycles per input sample.
        let fc = ROLLOFF * 0.5 * (i.min(o) as f64) / i as f64;
        let width = ZERO_CROSSINGS / (2.0 * fc);
        let half = width.ceil() as i64;
        let g = gcd(i, o);
        let n_phases = (o / g) as usize;
        let phases = (0..n_phases)
            .map(|j| {
                let frac = (j as u64 * g) as f64 / o as f64;
                let mut taps: Vec<f64> = (-half..=half)
                    .map(|m| {
                        let d = frac - m as f64;
                        if d.abs() >= width {
                            0.0
                        } else {
                            2.0 * fc * sinc(2.0 * fc * d) * blackman(d / width)
                        }
                    })
                    .collect();
                let sum: f64 = taps.iter().sum();
                if sum.abs() > 1e-9 {
                    taps.iter_mut().for_each(|t| *t /= sum);
                }
                taps.into_iter().map(|t| t as f32).collect()
            })
            .collect();
        Self { in_rate: i, out_rate: o, phases, half, buf: vec![0.0; half as usize], buf_start: -half, in_count: 0, next_out: 0 }
    }

    pub fn in_rate(&self) -> u32 {
        self.in_rate as u32
    }

    fn passthrough(&self) -> bool {
        self.phases.is_empty()
    }

    /// Feed input; returns every output frame the input now fully determines.
    pub fn process(&mut self, input: &[f32]) -> Vec<f32> {
        if self.passthrough() {
            self.in_count += input.len() as u64;
            self.next_out += input.len() as u64;
            return input.to_vec();
        }
        self.buf.extend_from_slice(input);
        self.in_count += input.len() as u64;
        let mut out = Vec::with_capacity(input.len() * self.out_rate as usize / self.in_rate as usize + 2);
        self.produce(self.in_count as i64, u64::MAX, &mut out);
        out
    }

    /// Emit the outputs whose time falls before the end of the input, padding
    /// the lookahead with silence. The resampler then starts over.
    pub fn flush(&mut self) -> Vec<f32> {
        let mut out = Vec::new();
        if !self.passthrough() {
            let total = self.in_count;
            let last = (total * self.out_rate).div_ceil(self.in_rate);
            self.buf.extend(std::iter::repeat_n(0.0, self.half as usize + 1));
            let available = total as i64 + self.half + 1;
            self.produce(available, last, &mut out);
            self.buf.clear();
            self.buf.extend(std::iter::repeat_n(0.0, self.half as usize));
            self.buf_start = -self.half;
        }
        self.in_count = 0;
        self.next_out = 0;
        out
    }

    /// Outputs whose taps lie below `available` (absolute input index), up to `limit`.
    fn produce(&mut self, available: i64, limit: u64, out: &mut Vec<f32>) {
        let g = gcd(self.in_rate, self.out_rate);
        while self.next_out < limit {
            let num = self.next_out * self.in_rate;
            let i = (num / self.out_rate) as i64;
            if i + self.half >= available {
                break;
            }
            let phase = &self.phases[((num % self.out_rate) / g) as usize];
            let lo = (i - self.half - self.buf_start) as usize;
            let window = &self.buf[lo..lo + phase.len()];
            let acc: f32 = window.iter().zip(phase).map(|(x, c)| x * c).sum();
            out.push(acc);
            self.next_out += 1;
        }
        // Keep only what the next output still needs.
        let next_i = ((self.next_out * self.in_rate) / self.out_rate) as i64;
        let keep_from = next_i - self.half;
        if keep_from > self.buf_start {
            let drop = ((keep_from - self.buf_start) as usize).min(self.buf.len());
            self.buf.drain(..drop);
            self.buf_start += drop as i64;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine(rate: u32, freq: f64, n: usize) -> Vec<f32> {
        (0..n).map(|k| (2.0 * PI * freq * k as f64 / rate as f64).sin() as f32 * 0.5).collect()
    }

    fn run(r: &mut Resampler, input: &[f32], step: usize) -> Vec<f32> {
        let mut out = Vec::new();
        for c in input.chunks(step) {
            out.extend(r.process(c));
        }
        out.extend(r.flush());
        out
    }

    #[test]
    fn keeps_a_tone_in_place_with_no_delay() {
        for rate in [48_000u32, 44_100, 32_000, 22_050, 8_000, 96_000] {
            let input = sine(rate, 1000.0, rate as usize);
            let mut r = Resampler::new(rate, 16_000);
            let out = run(&mut r, &input, 480);
            assert_eq!(out.len(), 16_000, "rate {rate}");
            let expected = sine(16_000, 1000.0, 16_000);
            let worst = out[200..15_800]
                .iter()
                .zip(&expected[200..15_800])
                .map(|(a, b)| (a - b).abs())
                .fold(0.0f32, f32::max);
            assert!(worst < 2e-3, "rate {rate}: worst error {worst}");
        }
    }

    #[test]
    fn removes_what_would_alias() {
        // 10 kHz is above the 8 kHz Nyquist of the output.
        let input = sine(48_000, 10_000.0, 48_000);
        let mut r = Resampler::new(48_000, 16_000);
        let out = run(&mut r, &input, 1000);
        let p = out[200..15_800].iter().fold(0.0f32, |p, s| p.max(s.abs()));
        assert!(p < 0.001, "aliased peak {p}");
    }

    #[test]
    fn chunking_does_not_change_the_output() {
        let input = sine(44_100, 440.0, 30_000);
        let a = run(&mut Resampler::new(44_100, 16_000), &input, 30_000);
        let b = run(&mut Resampler::new(44_100, 16_000), &input, 7);
        let c = run(&mut Resampler::new(44_100, 16_000), &input, 441);
        assert_eq!(a, b);
        assert_eq!(a, c);
        assert_eq!(a.len(), (30_000u64 * 16_000).div_ceil(44_100) as usize);
    }

    #[test]
    fn same_rate_passes_through() {
        let input = sine(16_000, 300.0, 1000);
        let mut r = Resampler::new(16_000, 16_000);
        assert_eq!(run(&mut r, &input, 100), input);
    }

    #[test]
    fn keeps_dc_level() {
        let mut r = Resampler::new(48_000, 16_000);
        let out = run(&mut r, &vec![0.25; 48_000], 512);
        for s in &out[100..15_900] {
            assert!((s - 0.25).abs() < 1e-4);
        }
    }
}

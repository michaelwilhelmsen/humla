//! Echo cancellation while a take is captured: the mic cleaned block by block
//! as the two streams arrive, for the live transcript.
//!
//! The same canceller as [`crate::aec`] (filter, then residual suppression),
//! run once and causally. The lag is not known up front, so it is measured on
//! the way: a GCC-PHAT window every [`LiveConfig::hop_s`] while searching, and
//! every [`DelayConfig::window_s`] once found. Until enough windows agree the
//! filter gets a silent reference, which passes the mic through unchanged one
//! block late, so the output never skips or repeats a sample.
//!
//! Both streams count samples from their own first frame, as their WAVs do,
//! and [`LiveCanceller::pull`] returns as much cleaned mic as both have
//! delivered for.

use crate::aec::{AecConfig, AecReport, Block, Mdf, Suppressor, Tally};
use crate::delay::{gcc_peak, tukey, DelayConfig};
use crate::fft::Fft;
use crate::stats::{dbfs, median};
use std::time::{Duration, Instant};

/// How far into the filter the direct path is placed. Wider than offline,
/// where the lag is known before the filter starts: when the mic drops frames
/// its echo lands earlier until the search follows, and a path pushed in front
/// of the filter can't be modelled at all.
pub const MARGIN_MS: f64 = 30.0;

/// A lag this far from the one in use is a jump, which independent windows
/// must agree on, rather than drift.
const JUMP_MS: f64 = 20.0;
const JUMP_MEMORY_S: f64 = 60.0;
/// The first lag also needs windows that don't overlap, though fewer than a
/// jump: one stretch of a voice in both streams can't lock it alone.
const FIRST_INDEPENDENT: usize = 2;
/// Where a lag measured after a seed may replace it as a first lock would:
/// the path adds to the start offset, and a Bluetooth output can add hundreds
/// of milliseconds.
const SEED_BELOW_MS: f64 = 20.0;
const SEED_ABOVE_MS: f64 = 1_000.0;

#[derive(Clone, Debug)]
pub struct LiveConfig {
    pub aec: AecConfig,
    /// The lag search, as the offline track runs it. Its `hop_s` is the hop
    /// once a lag is found.
    pub delay: DelayConfig,
    /// The hop while no lag is found yet.
    pub hop_s: f64,
    /// A lag is taken once this many of the last [`LiveConfig::recent`] valid
    /// windows agree on it within `delay.step_ms`.
    pub agreeing: usize,
    pub recent: usize,
    /// How far the mic may run ahead of the system stream it needs before the
    /// missing reference is taken as silence.
    pub max_wait_s: f64,
    /// A lag to start from, before one is measured.
    pub seed_ms: Option<f64>,
}

impl Default for LiveConfig {
    fn default() -> Self {
        Self {
            aec: AecConfig {
                margin_ms: MARGIN_MS,
                ..AecConfig::default()
            },
            delay: DelayConfig {
                threads: 1,
                ..DelayConfig::default()
            },
            hop_s: 1.0,
            agreeing: 3,
            recent: 5,
            max_wait_s: 2.0,
            seed_ms: None,
        }
    }
}

/// When the lag was taken or moved, by the mic's clock.
#[derive(Clone, Debug, serde::Serialize)]
pub struct LagChange {
    pub at_s: f64,
    pub lag_ms: f64,
}

#[derive(Clone, Debug, serde::Serialize)]
pub struct LiveReport {
    /// Mic time the first lag was taken at; none when no echo was found.
    pub locked_at_s: Option<f64>,
    pub changes: Vec<LagChange>,
    pub windows: usize,
    pub valid_windows: usize,
    /// The whole take.
    pub all: AecReport,
    /// Only the blocks cancelled with a lag in hand.
    pub locked: AecReport,
    /// Processing time of the lag search and of the canceller.
    pub search_ms: f64,
    pub cancel_ms: f64,
}

/// A stream from an absolute sample index on; older samples are dropped once
/// nothing needs them.
struct History {
    base: usize,
    samples: Vec<f32>,
}

impl History {
    fn new() -> Self {
        Self {
            base: 0,
            samples: Vec::new(),
        }
    }

    fn len(&self) -> usize {
        self.base + self.samples.len()
    }

    /// Sample `n`, silence outside what is held.
    fn at(&self, n: isize) -> f64 {
        if n < self.base as isize {
            return 0.0;
        }
        self.samples
            .get(n as usize - self.base)
            .map_or(0.0, |&v| v as f64)
    }

    fn drop_before(&mut self, n: usize) {
        // Amortised: drain only once ten seconds of 16 kHz can go.
        if n > self.base + 160_000 {
            self.samples.drain(..n - self.base);
            self.base = n;
        }
    }
}

/// One block of the mic, the reference, the filter's error and its echo
/// estimate, reused from block to block.
#[derive(Default)]
struct Buffers {
    d: Vec<f64>,
    x: Vec<f64>,
    e: Vec<f64>,
    y: Vec<f64>,
    e32: Vec<f32>,
    y32: Vec<f32>,
}

impl Buffers {
    fn new(b: usize) -> Self {
        Self {
            d: vec![0.0; b],
            x: vec![0.0; b],
            e: vec![0.0; b],
            y: vec![0.0; b],
            e32: vec![0.0; b],
            y32: vec![0.0; b],
        }
    }
}

pub struct LiveCanceller {
    cfg: LiveConfig,
    rate: f64,
    b: usize,
    partitions: usize,
    mic: History,
    sys: History,
    mdf: Mdf,
    stage: Suppressor,
    next_block: usize,
    /// The block through the filter whose stage-3 output comes with the next.
    pending: Option<(Block, usize, bool)>,
    lag_ms: Option<f64>,
    // Lag search.
    window: usize,
    max_lag: usize,
    fft: Fft,
    taper: Vec<f64>,
    next_window: usize,
    recent: Vec<f64>,
    /// Valid windows (start, lag) before a lag is found, or far from the one in
    /// use since it was last heard; at most [`JUMP_MEMORY_S`] old.
    elsewhere: Vec<(usize, f64)>,
    /// The seed, while no measured lag has confirmed or replaced it.
    seeded: Option<f64>,
    jump_memory: usize,
    /// The last valid window agreed with the lag in use: search at the slow
    /// hop. A disagreeing one, a possible step, goes back to the fast one.
    steady: bool,
    // Report.
    locked_at_s: Option<f64>,
    changes: Vec<LagChange>,
    windows: usize,
    valid_windows: usize,
    all: Tally,
    locked: Tally,
    blocks_locked: usize,
    search_time: Duration,
    cancel_time: Duration,
    emitted: usize,
    buffers: Buffers,
}

impl LiveCanceller {
    pub fn new(rate: u32, cfg: LiveConfig) -> Self {
        let rate_f = rate as f64;
        let b = cfg.aec.block.max(16);
        let partitions = ((cfg.aec.tail_ms / 1000.0 * rate_f) / b as f64)
            .ceil()
            .max(1.0) as usize;
        let window = (cfg.delay.window_s * rate_f).round() as usize;
        let max_lag = (cfg.delay.max_lag_ms / 1000.0 * rate_f).round() as usize;
        let seed = cfg.seed_ms;
        let mut me = Self {
            rate: rate_f,
            b,
            partitions,
            mic: History::new(),
            sys: History::new(),
            mdf: Mdf::new(b, partitions, rate_f),
            stage: Suppressor::new(b, &cfg.aec),
            next_block: 0,
            pending: None,
            lag_ms: None,
            window,
            max_lag,
            fft: Fft::new((window + 2 * max_lag).next_power_of_two()),
            taper: tukey(window, 0.1),
            next_window: 0,
            recent: Vec::new(),
            elsewhere: Vec::new(),
            seeded: None,
            jump_memory: (JUMP_MEMORY_S * rate_f) as usize,
            steady: false,
            locked_at_s: None,
            changes: Vec::new(),
            windows: 0,
            valid_windows: 0,
            all: Tally::new(b),
            locked: Tally::new(b),
            blocks_locked: 0,
            search_time: Duration::ZERO,
            cancel_time: Duration::ZERO,
            emitted: 0,
            buffers: Buffers::new(b),
            cfg,
        };
        if let Some(lag) = seed {
            me.seed(lag);
        }
        me
    }

    /// Start cancelling at `lag_ms` before one is measured, if none is yet.
    /// The first lag measured within reach of it confirms or replaces it.
    pub fn seed(&mut self, lag_ms: f64) {
        if self.lag_ms.is_some() || !lag_ms.is_finite() {
            return;
        }
        let at_s = (self.next_block * self.b) as f64 / self.rate;
        self.lag_ms = Some(lag_ms);
        self.seeded = Some(lag_ms);
        self.locked_at_s = Some(at_s);
        self.changes.push(LagChange { at_s, lag_ms });
    }

    pub fn push_mic(&mut self, samples: &[f32]) {
        self.mic.samples.extend_from_slice(samples);
    }

    pub fn push_sys(&mut self, samples: &[f32]) {
        self.sys.samples.extend_from_slice(samples);
    }

    pub fn lag_ms(&self) -> Option<f64> {
        self.lag_ms
    }

    /// The cleaned mic both streams have delivered for, appended to `out`.
    pub fn pull(&mut self, out: &mut Vec<f32>) {
        self.run(out, false);
    }

    /// Everything left, the missing reference as silence. `out` then holds as
    /// many samples as the mic delivered.
    pub fn finish(&mut self, out: &mut Vec<f32>) -> LiveReport {
        self.run(out, true);
        let total = self.mic.len();
        if self.emitted < total {
            let zeros = vec![0.0f32; self.b];
            let done = self.stage.push(&zeros, &zeros, self.mdf.leak).to_vec();
            self.finish_pending(&done, out);
        }
        out.truncate(out.len() - self.emitted.saturating_sub(total));
        let blocks = self.next_block;
        let all = std::mem::replace(&mut self.all, Tally::new(self.b));
        let locked = std::mem::replace(&mut self.locked, Tally::new(self.b));
        LiveReport {
            locked_at_s: self.locked_at_s,
            changes: self.changes.clone(),
            windows: self.windows,
            valid_windows: self.valid_windows,
            all: all.report(self.partitions, blocks),
            locked: locked.report(self.partitions, self.blocks_locked),
            search_ms: self.search_time.as_secs_f64() * 1000.0,
            cancel_ms: self.cancel_time.as_secs_f64() * 1000.0,
        }
    }

    fn run(&mut self, out: &mut Vec<f32>, end: bool) {
        loop {
            self.search(end);
            if !self.ready(end) {
                break;
            }
            self.process_block(out);
        }
        self.trim();
    }

    /// Samples the reference is read behind the mic: the lag less the
    /// filter's margin.
    fn back(&self) -> Option<isize> {
        self.lag_ms
            .map(|lag| ((lag - self.cfg.aec.margin_ms) / 1000.0 * self.rate).round() as isize)
    }

    fn ready(&self, end: bool) -> bool {
        let last = (self.next_block + 1) * self.b;
        if end {
            return self.next_block * self.b < self.mic.len();
        }
        if self.mic.len() < last {
            return false;
        }
        match self.back() {
            None => true,
            Some(back) => {
                let need = last as isize - back;
                let waited = self.mic.len() as isize - self.sys.len() as isize - back;
                need <= self.sys.len() as isize || waited as f64 > self.cfg.max_wait_s * self.rate
            }
        }
    }

    fn process_block(&mut self, out: &mut Vec<f32>) {
        let started = Instant::now();
        let (b, blk) = (self.b, self.next_block);
        let back = self.back();
        let Buffers {
            mut d,
            mut x,
            mut e,
            mut y,
            mut e32,
            mut y32,
        } = std::mem::take(&mut self.buffers);
        for i in 0..b {
            let n = (blk * b + i) as isize;
            d[i] = self.mic.at(n);
            x[i] = back.map_or(0.0, |back| self.sys.at(n - back));
        }
        self.mdf.process(&d, &x, &mut e, &mut y);
        for i in 0..b {
            (e32[i], y32[i]) = (e[i] as f32, y[i] as f32);
        }
        let done = self.stage.push(&e32, &y32, self.mdf.leak).to_vec();
        self.finish_pending(&done, out);
        let mut block = Block {
            leak: self.mdf.leak,
            ..Block::default()
        };
        for i in 0..b {
            block.mic += d[i] * d[i];
            block.reference += x[i] * x[i];
            block.echo += (y32[i] as f64).powi(2);
            block.linear += (e32[i] as f64).powi(2);
        }
        self.pending = Some((block, blk, back.is_some()));
        self.buffers = Buffers {
            d,
            x,
            e,
            y,
            e32,
            y32,
        };
        self.next_block += 1;
        self.cancel_time += started.elapsed();
    }

    fn finish_pending(&mut self, done: &[f32], out: &mut Vec<f32>) {
        let Some((mut block, _, locked)) = self.pending.take() else {
            return;
        };
        for &v in done {
            block.cleaned += (v as f64).powi(2);
        }
        out.extend_from_slice(done);
        self.emitted += done.len();
        if locked {
            self.blocks_locked += 1;
            self.locked.add(&block);
        }
        self.all.add(&block);
    }

    /// Every lag window both streams now cover.
    fn search(&mut self, end: bool) {
        let started = Instant::now();
        let (w, l) = (self.window, self.max_lag);
        while self.sys.len() >= self.next_window + w
            && (self.mic.len() >= self.next_window + w + l
                || (end && self.mic.len() >= self.next_window + w))
        {
            let start = self.next_window;
            self.measure(start);
            let hop = if self.steady {
                self.cfg.delay.hop_s
            } else {
                self.cfg.hop_s
            };
            self.next_window += ((hop * self.rate).round() as usize).max(1);
        }
        self.search_time += started.elapsed();
    }

    fn measure(&mut self, start: usize) {
        let (w, l) = (self.window, self.max_lag);
        self.windows += 1;
        let reference: Vec<f64> = (0..w).map(|i| self.sys.at((start + i) as isize)).collect();
        let level = (reference.iter().map(|v| v * v).sum::<f64>() / w as f64).sqrt();
        if dbfs(level) < self.cfg.delay.min_ref_dbfs {
            return;
        }
        let reference: Vec<f64> = reference
            .iter()
            .zip(&self.taper)
            .map(|(v, t)| v * t)
            .collect();
        let sig: Vec<f64> = (0..w + 2 * l)
            .map(|i| self.mic.at(start as isize + i as isize - l as isize))
            .collect();
        let Some(peak) = gcc_peak(&self.fft, &sig, &reference, l, self.rate, &self.cfg.delay)
        else {
            return;
        };
        if peak.prominence < self.cfg.delay.min_prominence {
            return;
        }
        self.valid_windows += 1;
        let found = peak.lag / self.rate * 1000.0;
        let step = self.cfg.delay.step_ms;
        let plausible = self
            .seeded
            .map(|seed| (seed - SEED_BELOW_MS, seed + SEED_ABOVE_MS));
        let candidate = match self.lag_ms {
            None => {
                self.remember(start, found);
                self.consensus(self.cfg.agreeing, FIRST_INDEPENDENT, None)
            }
            // A seed is a lower bound, short by the output and acoustic path:
            // the first lag measured above it replaces it as a first lock would.
            Some(cur)
                if (cur - found).abs() > step
                    && plausible.is_some_and(|(lo, hi)| (lo..=hi).contains(&found)) =>
            {
                self.steady = false;
                self.remember(start, found);
                self.consensus(self.cfg.agreeing, FIRST_INDEPENDENT, plausible)
            }
            Some(cur) if (cur - found).abs() > JUMP_MS => {
                self.steady = false;
                self.remember(start, found);
                self.consensus(self.cfg.agreeing, self.cfg.agreeing, None)
            }
            Some(cur) => {
                self.steady = (cur - found).abs() <= step;
                if self.steady {
                    self.seeded = None;
                }
                // The lag in use is still heard: whatever pointed elsewhere was
                // something else, such as the user's voice coming back in the
                // system stream from the far end.
                self.elsewhere.clear();
                self.recent.push(found);
                if self.recent.len() > self.cfg.recent {
                    self.recent.remove(0);
                }
                agreed(&self.recent, step, self.cfg.agreeing)
            }
        };
        let Some(lag) = candidate else { return };
        self.seeded = None;
        // Moves under a twentieth of a millisecond are noise in the estimate.
        if self.lag_ms.is_some_and(|cur| (cur - lag).abs() < 0.05) {
            return;
        }
        if self.lag_ms.is_some_and(|cur| (cur - lag).abs() > JUMP_MS) {
            self.recent = vec![lag; self.cfg.agreeing];
            self.elsewhere.clear();
            self.steady = true;
        }
        let at_s = (self.next_block * self.b) as f64 / self.rate;
        if self.locked_at_s.is_none() {
            self.locked_at_s = Some(at_s);
        }
        let old = self.back();
        self.lag_ms = Some(lag);
        if let (Some(old), Some(new)) = (old, self.back()) {
            self.mdf.shift_taps(new - old);
        }
        self.changes.push(LagChange { at_s, lag_ms: lag });
    }

    fn remember(&mut self, start: usize, lag: f64) {
        self.elsewhere
            .retain(|&(at, _)| at + self.jump_memory > start);
        self.elsewhere.push((start, lag));
    }

    /// A lag at least `total` of the remembered windows find, `independent`
    /// of them not overlapping: overlapping windows hear the same audio, and
    /// one long stretch of speech would otherwise outvote the echo.
    fn consensus(
        &self,
        total: usize,
        independent: usize,
        within: Option<(f64, f64)>,
    ) -> Option<f64> {
        let step = self.cfg.delay.step_ms;
        let inside = |lag: f64| within.is_none_or(|(lo, hi)| (lo..=hi).contains(&lag));
        self.elsewhere
            .iter()
            .filter(|&&(_, lag)| inside(lag))
            .find_map(|&(_, lag)| {
                let (mut last, mut apart): (Option<usize>, usize) = (None, 0);
                let mut lags = Vec::new();
                for &(at, other) in &self.elsewhere {
                    if (other - lag).abs() <= step {
                        lags.push(other);
                        if last.is_none_or(|l| at >= l + self.window) {
                            last = Some(at);
                            apart += 1;
                        }
                    }
                }
                (lags.len() >= total && apart >= independent).then(|| median(&lags).unwrap_or(lag))
            })
    }

    /// Drop what neither the lag search nor the filter can still read.
    fn trim(&mut self) {
        let here = self.next_block * self.b;
        let mic_from = here.min(self.next_window.saturating_sub(self.max_lag));
        let sys_from = match self.back() {
            Some(back) => (here as isize - back.max(0) - self.max_lag as isize).max(0) as usize,
            None => here.saturating_sub(self.max_lag),
        }
        .min(self.next_window);
        self.mic.drop_before(mic_from);
        self.sys.drop_before(sys_from);
    }
}

/// The lag at least `agreeing` of `recent` find within `step` ms of their
/// median.
fn agreed(recent: &[f64], step: f64, agreeing: usize) -> Option<f64> {
    let mid = median(recent)?;
    let agree: Vec<f64> = recent
        .iter()
        .copied()
        .filter(|v| (v - mid).abs() <= step)
        .collect();
    (agree.len() >= agreeing).then(|| median(&agree).unwrap_or(mid))
}

/// Run a whole take through [`LiveCanceller`] as a capture would deliver it:
/// both streams in `piece_ms` pieces, the system stream `sys_late_ms` behind.
pub fn simulate(
    mic: &[f32],
    sys: &[f32],
    rate: u32,
    cfg: LiveConfig,
    piece_ms: f64,
    sys_late_ms: f64,
) -> (Vec<f32>, LiveReport) {
    let piece = ((piece_ms / 1000.0 * rate as f64).round() as usize).max(1);
    let late = (sys_late_ms / 1000.0 * rate as f64).round().max(0.0) as usize;
    let mut live = LiveCanceller::new(rate, cfg);
    let mut out = Vec::with_capacity(mic.len());
    let mut at = 0;
    while at < mic.len().max(sys.len() + late) {
        let next = at + piece;
        if at < mic.len() {
            live.push_mic(&mic[at..next.min(mic.len())]);
        }
        let (from, to) = (at.saturating_sub(late), next.saturating_sub(late));
        if from < sys.len() && to > from {
            live.push_sys(&sys[from..to.min(sys.len())]);
        }
        live.pull(&mut out);
        at = next;
    }
    let report = live.finish(&mut out);
    (out, report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::synth::{masked_energy, scenario, ScenarioConfig};

    fn db(num: f64, den: f64) -> f64 {
        10.0 * (num / den).log10()
    }

    /// Echo removed where only the echo sounds and the user's level change
    /// where only they do, from `from_s` on.
    fn scores(
        cfg: &ScenarioConfig,
        live: LiveConfig,
        from_s: f64,
    ) -> (f64, f64, LiveReport, usize) {
        let s = scenario(cfg);
        let (out, report) = simulate(&s.mic, &s.sys, s.rate, live, 100.0, 60.0);
        let skip = |m: Vec<bool>| -> Vec<bool> {
            m.into_iter()
                .enumerate()
                .map(|(i, v)| v && i as f64 >= from_s * 100.0)
                .collect()
        };
        let (far, near) = (skip(s.far_only()), skip(s.near_only()));
        let erle = db(masked_energy(&s.echo, &far), masked_energy(&out, &far));
        let near_change = db(masked_energy(&out, &near), masked_energy(&s.mic, &near));
        (erle, near_change, report, out.len() - s.mic.len())
    }

    #[test]
    fn keeps_every_sample_in_order() {
        let s = scenario(&ScenarioConfig {
            dur_s: 20.0,
            ..Default::default()
        });
        let len = s.mic.len() - 77;
        let (out, _) = simulate(
            &s.mic[..len],
            &s.sys[..len],
            s.rate,
            LiveConfig::default(),
            37.0,
            60.0,
        );
        assert_eq!(out.len(), len);
    }

    #[test]
    fn passes_the_mic_through_untouched_until_a_lag_is_found() {
        // Headphones: the system stream never reaches the mic.
        let s = scenario(&ScenarioConfig {
            echo_db: -200.0,
            dur_s: 30.0,
            ..Default::default()
        });
        let (out, report) = simulate(&s.mic, &s.sys, s.rate, LiveConfig::default(), 100.0, 60.0);
        assert!(report.locked_at_s.is_none(), "{report:?}");
        let worst = s
            .mic
            .iter()
            .zip(&out)
            .map(|(a, b)| (a - b).abs())
            .fold(0.0f32, f32::max);
        assert!(worst < 1e-5, "the mic changed by {worst}");
    }

    #[test]
    fn finds_the_lag_within_seconds_and_cancels_after() {
        for (lag_ms, polarity) in [(157.0, 1.0), (420.0, -1.0), (-80.0, 1.0)] {
            let cfg = ScenarioConfig {
                lag_ms,
                polarity,
                dur_s: 120.0,
                ..Default::default()
            };
            let (erle, near, report, _) = scores(&cfg, LiveConfig::default(), 30.0);
            eprintln!(
                "lag {lag_ms}: locked at {:?} s, ERLE {erle:.1} dB, user alone {near:+.2} dB",
                report.locked_at_s
            );
            let locked = report.locked_at_s.expect("a lag");
            assert!(locked < 15.0, "lag found only at {locked} s");
            let found = report.changes.last().unwrap().lag_ms;
            assert!((found - lag_ms).abs() < 0.5, "lag {found} for {lag_ms}");
            assert!(erle > 30.0, "ERLE {erle:.1} dB");
            assert!(near.abs() < 0.5, "user alone {near:+.2} dB");
        }
    }

    #[test]
    fn follows_a_gap_in_the_system_stream() {
        let cfg = ScenarioConfig {
            lag_ms: 157.0,
            gap: Some((50.0, 12.0)),
            dur_s: 120.0,
            ..Default::default()
        };
        let (erle, _, report, _) = scores(&cfg, LiveConfig::default(), 70.0);
        eprintln!("gap: {:?}, ERLE after {erle:.1} dB", report.changes);
        // The system stream lost 12 ms, so its later samples come 12 ms early.
        let step = report
            .changes
            .iter()
            .find(|c| (c.lag_ms - 169.0).abs() < 1.0)
            .expect("the step");
        assert!(step.at_s < 72.0, "step followed only at {} s", step.at_s);
        assert!(erle > 30.0, "ERLE {erle:.1} dB");
    }

    #[test]
    fn the_users_voice_coming_back_from_the_far_end_moves_nothing() {
        // The far end's own canceller leaks the user's voice back into the
        // system stream 1.5 s later: the mic then leads sys by 1.5 s while the
        // user talks, and the echo still sits at its own lag.
        let s = scenario(&ScenarioConfig {
            dur_s: 180.0,
            ..Default::default()
        });
        let back = (1.5 * s.rate as f64) as usize;
        let sys: Vec<f32> = (0..s.sys.len())
            .map(|n| s.sys[n] + if n >= back { s.near[n - back] } else { 0.0 })
            .collect();
        let (_, report) = simulate(&s.mic, &sys, s.rate, LiveConfig::default(), 100.0, 60.0);
        eprintln!("leak back: {:?}", report.changes);
        assert!(
            report
                .changes
                .iter()
                .all(|c| (c.lag_ms - 157.0).abs() < 1.0),
            "{:?}",
            report.changes
        );
    }

    #[test]
    fn a_seeded_lag_cancels_from_the_start() {
        let cfg = ScenarioConfig {
            dur_s: 40.0,
            ..Default::default()
        };
        let live = LiveConfig {
            seed_ms: Some(157.0),
            ..LiveConfig::default()
        };
        let (erle, _, _, _) = scores(&cfg, live, 5.0);
        assert!(erle > 25.0, "ERLE {erle:.1} dB");
    }

    #[test]
    fn a_seed_short_of_the_path_is_replaced_soon() {
        // The start offset leaves out the output and acoustic path. Replaced
        // as soon as an unseeded run would lock (11 s in this scenario).
        let s = scenario(&ScenarioConfig {
            dur_s: 60.0,
            ..Default::default()
        });
        let live = LiveConfig {
            seed_ms: Some(129.0),
            ..LiveConfig::default()
        };
        let (_, report) = simulate(&s.mic, &s.sys, s.rate, live, 100.0, 60.0);
        eprintln!("short seed: {:?}", report.changes);
        let last = report.changes.last().unwrap();
        assert!((last.lag_ms - 157.0).abs() < 1.0, "{:?}", report.changes);
        assert!(last.at_s < 12.0, "{:?}", report.changes);
    }

    #[test]
    fn a_seed_after_the_capture_started_takes_effect() {
        let mut live = LiveCanceller::new(16_000, LiveConfig::default());
        live.push_mic(&[0.0; 8_000]);
        live.seed(157.0);
        live.seed(300.0);
        assert_eq!(live.lag_ms(), Some(157.0));
    }
}

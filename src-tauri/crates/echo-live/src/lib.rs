//! [`LiveCanceller`] behind a C ABI, for the macOS capture sidecar. The header
//! is `audio-capture/Sources/HumlaEchoLive/humla_echo_live.h`.
//!
//! Every mic sample pushed comes out once, in order, so the chunks cut from
//! the cleaned mic keep the raw mic's timeline. If the canceller panics, the
//! mic it still held and everything after it come out as pushed.

use std::collections::VecDeque;
use std::ffi::c_char;
use std::panic::{catch_unwind, AssertUnwindSafe};

use echo_probe::live::{LiveCanceller, LiveConfig};

pub struct Live {
    canceller: Option<LiveCanceller>,
    /// Mic pushed and not yet given back by the canceller.
    raw: VecDeque<f32>,
    ready: VecDeque<f32>,
    scratch: Vec<f32>,
    finished: bool,
    report: Option<serde_json::Value>,
    failure: Option<String>,
}

impl Live {
    pub fn new(rate: u32) -> Self {
        Self {
            canceller: Some(LiveCanceller::new(rate, LiveConfig::default())),
            raw: VecDeque::new(),
            ready: VecDeque::new(),
            scratch: Vec::new(),
            finished: false,
            report: None,
            failure: None,
        }
    }

    pub fn seed(&mut self, lag_ms: f64) {
        if !self.finished {
            self.guarded(|c| c.seed(lag_ms));
        }
    }

    pub fn push_mic(&mut self, samples: &[f32]) {
        if self.finished {
            return;
        }
        let clean: Vec<f32> = samples
            .iter()
            .map(|&v| if v.is_finite() { v } else { 0.0 })
            .collect();
        self.raw.extend(&clean);
        self.guarded(|c| c.push_mic(&clean));
        self.drain_if_failed();
    }

    pub fn push_sys(&mut self, samples: &[f32]) {
        if self.finished {
            return;
        }
        let clean: Vec<f32> = samples
            .iter()
            .map(|&v| if v.is_finite() { v } else { 0.0 })
            .collect();
        self.guarded(|c| c.push_sys(&clean));
        self.drain_if_failed();
    }

    pub fn pull(&mut self, out: &mut [f32]) -> usize {
        if !self.finished {
            let mut scratch = std::mem::take(&mut self.scratch);
            if self.guarded(|c| c.pull(&mut scratch)).is_some() {
                self.take(&scratch);
            }
            scratch.clear();
            self.scratch = scratch;
            self.drain_if_failed();
        }
        let n = out.len().min(self.ready.len());
        for (o, v) in out.iter_mut().zip(self.ready.drain(..n)) {
            *o = v;
        }
        n
    }

    pub fn finish(&mut self) {
        if self.finished {
            return;
        }
        let mut scratch = std::mem::take(&mut self.scratch);
        if let Some(report) = self.guarded(|c| c.finish(&mut scratch)) {
            self.take(&scratch);
            self.report = serde_json::to_value(&report).ok();
        }
        self.canceller = None;
        self.finished = true;
        // Whatever the canceller didn't give back, as pushed.
        self.ready.extend(self.raw.drain(..));
    }

    pub fn report(&self) -> String {
        let mut v = self.report.clone().unwrap_or_else(|| serde_json::json!({}));
        if let (Some(map), Some(failure)) = (v.as_object_mut(), &self.failure) {
            map.insert("failed".into(), failure.clone().into());
        }
        v.to_string()
    }

    fn take(&mut self, cleaned: &[f32]) {
        let n = cleaned.len().min(self.raw.len());
        self.raw.drain(..n);
        self.ready.extend(&cleaned[..n]);
    }

    fn drain_if_failed(&mut self) {
        if self.canceller.is_none() {
            self.ready.extend(self.raw.drain(..));
        }
    }

    fn guarded<T>(&mut self, f: impl FnOnce(&mut LiveCanceller) -> T) -> Option<T> {
        let c = self.canceller.as_mut()?;
        match catch_unwind(AssertUnwindSafe(|| f(c))) {
            Ok(v) => Some(v),
            Err(e) => {
                let msg = e
                    .downcast_ref::<&str>()
                    .map(|s| s.to_string())
                    .or_else(|| e.downcast_ref::<String>().cloned())
                    .unwrap_or_else(|| "panic".into());
                self.failure = Some(msg);
                self.canceller = None;
                None
            }
        }
    }
}

/// The C handle.
pub struct HumlaEchoLive(Live);

/// Null if the rate is zero or the canceller can't be built.
#[no_mangle]
pub extern "C" fn humla_echo_live_new(sample_rate: u32) -> *mut HumlaEchoLive {
    if sample_rate == 0 {
        return std::ptr::null_mut();
    }
    match catch_unwind(|| Live::new(sample_rate)) {
        Ok(live) => Box::into_raw(Box::new(HumlaEchoLive(live))),
        Err(_) => std::ptr::null_mut(),
    }
}

/// # Safety
/// `handle` comes from [`humla_echo_live_new`] and is not used again.
#[no_mangle]
pub unsafe extern "C" fn humla_echo_live_free(handle: *mut HumlaEchoLive) {
    if !handle.is_null() {
        drop(Box::from_raw(handle));
    }
}

/// # Safety
/// `handle` is live and used from one thread at a time.
#[no_mangle]
pub unsafe extern "C" fn humla_echo_live_seed(handle: *mut HumlaEchoLive, lag_ms: f64) {
    if let Some(h) = handle.as_mut() {
        h.0.seed(lag_ms);
    }
}

/// # Safety
/// As [`humla_echo_live_seed`], and `samples` holds `len` floats.
#[no_mangle]
pub unsafe extern "C" fn humla_echo_live_push_mic(
    handle: *mut HumlaEchoLive,
    samples: *const f32,
    len: usize,
) {
    if let (Some(h), Some(s)) = (handle.as_mut(), slice(samples, len)) {
        h.0.push_mic(s);
    }
}

/// # Safety
/// As [`humla_echo_live_push_mic`].
#[no_mangle]
pub unsafe extern "C" fn humla_echo_live_push_sys(
    handle: *mut HumlaEchoLive,
    samples: *const f32,
    len: usize,
) {
    if let (Some(h), Some(s)) = (handle.as_mut(), slice(samples, len)) {
        h.0.push_sys(s);
    }
}

/// # Safety
/// As [`humla_echo_live_seed`], and `out` has room for `cap` floats.
#[no_mangle]
pub unsafe extern "C" fn humla_echo_live_pull(
    handle: *mut HumlaEchoLive,
    out: *mut f32,
    cap: usize,
) -> usize {
    match handle.as_mut() {
        Some(h) if !out.is_null() && cap > 0 => h.0.pull(std::slice::from_raw_parts_mut(out, cap)),
        _ => 0,
    }
}

/// # Safety
/// As [`humla_echo_live_seed`].
#[no_mangle]
pub unsafe extern "C" fn humla_echo_live_finish(handle: *mut HumlaEchoLive) {
    if let Some(h) = handle.as_mut() {
        h.0.finish();
    }
}

/// # Safety
/// As [`humla_echo_live_seed`], and `out` has room for `cap` bytes.
#[no_mangle]
pub unsafe extern "C" fn humla_echo_live_report(
    handle: *mut HumlaEchoLive,
    out: *mut c_char,
    cap: usize,
) -> usize {
    let Some(h) = handle.as_ref() else { return 0 };
    let text = h.0.report();
    if !out.is_null() && cap > 0 {
        let n = text.len().min(cap - 1);
        std::ptr::copy_nonoverlapping(text.as_ptr(), out.cast::<u8>(), n);
        *out.add(n) = 0;
    }
    text.len()
}

unsafe fn slice<'a>(samples: *const f32, len: usize) -> Option<&'a [f32]> {
    (!samples.is_null() && len > 0).then(|| std::slice::from_raw_parts(samples, len))
}

#[cfg(test)]
mod tests {
    use super::*;
    use echo_probe::synth::{scenario, ScenarioConfig};

    fn energy(v: &[f32]) -> f64 {
        v.iter().map(|&x| (x as f64) * (x as f64)).sum()
    }

    /// Both streams in 100 ms pieces through the C ABI, sys 60 ms behind.
    fn run(
        mic: &[f32],
        sys: &[f32],
        seed: Option<f64>,
        finish_early: Option<usize>,
    ) -> (Vec<f32>, String) {
        let piece = 1_600;
        let late = 960;
        let h = humla_echo_live_new(16_000);
        assert!(!h.is_null());
        let mut out = Vec::new();
        let mut buf = vec![0.0f32; 700];
        let drain = |out: &mut Vec<f32>, buf: &mut Vec<f32>| loop {
            let n = unsafe { humla_echo_live_pull(h, buf.as_mut_ptr(), buf.len()) };
            out.extend_from_slice(&buf[..n]);
            if n < buf.len() {
                break;
            }
        };
        unsafe {
            if let Some(lag) = seed {
                humla_echo_live_seed(h, lag);
            }
            let mut at = 0;
            while at < mic.len() {
                if finish_early == Some(at) {
                    humla_echo_live_finish(h);
                }
                let next = (at + piece).min(mic.len());
                humla_echo_live_push_mic(h, mic[at..next].as_ptr(), next - at);
                let (from, to) = (at.saturating_sub(late), next.saturating_sub(late));
                if to > from {
                    humla_echo_live_push_sys(h, sys[from..to].as_ptr(), to - from);
                }
                drain(&mut out, &mut buf);
                at = next;
            }
            humla_echo_live_finish(h);
            drain(&mut out, &mut buf);
            let need = humla_echo_live_report(h, std::ptr::null_mut(), 0);
            let mut text = vec![0u8; need + 1];
            humla_echo_live_report(h, text.as_mut_ptr().cast(), text.len());
            humla_echo_live_free(h);
            text.pop();
            (out, String::from_utf8(text).unwrap())
        }
    }

    #[test]
    fn cancels_through_the_c_abi_and_keeps_every_sample() {
        let s = scenario(&ScenarioConfig {
            dur_s: 40.0,
            near_db: -60.0,
            ..Default::default()
        });
        let (out, report) = run(&s.mic, &s.sys, Some(157.0), None);
        assert_eq!(out.len(), s.mic.len());
        let tail = s.mic.len() / 2;
        let removed = 10.0 * (energy(&s.mic[tail..]) / energy(&out[tail..])).log10();
        assert!(removed > 20.0, "{removed:.1} dB");
        let v: serde_json::Value = serde_json::from_str(&report).unwrap();
        assert!(
            v["changes"].as_array().is_some_and(|c| !c.is_empty()),
            "{report}"
        );
        assert!(v.get("failed").is_none());
    }

    #[test]
    fn pushes_after_finish_are_dropped() {
        let s = scenario(&ScenarioConfig {
            dur_s: 6.0,
            ..Default::default()
        });
        let (out, _) = run(&s.mic, &s.sys, None, Some(16_000));
        assert_eq!(out.len(), 16_000);
    }

    #[test]
    fn a_failed_canceller_passes_the_mic_through() {
        let mut live = Live::new(16_000);
        live.push_mic(&[0.25; 3_000]);
        live.guarded(|_| panic!("boom"));
        live.push_mic(&[0.5; 1_000]);
        let mut out = vec![0.0; 10_000];
        let n = live.pull(&mut out);
        assert_eq!(n, 4_000);
        assert!(out[..3_000].iter().all(|&v| v == 0.25));
        assert!(out[3_000..4_000].iter().all(|&v| v == 0.5));
        live.finish();
        assert!(live.report().contains("boom"));
    }

    #[test]
    fn null_and_empty_arguments_do_nothing() {
        unsafe {
            humla_echo_live_push_mic(std::ptr::null_mut(), [0.0f32].as_ptr(), 1);
            humla_echo_live_finish(std::ptr::null_mut());
            humla_echo_live_free(std::ptr::null_mut());
            assert_eq!(
                humla_echo_live_pull(std::ptr::null_mut(), std::ptr::null_mut(), 4),
                0
            );
            assert!(humla_echo_live_new(0).is_null());
            let h = humla_echo_live_new(16_000);
            humla_echo_live_push_mic(h, std::ptr::null(), 10);
            let mut b = [0.0f32; 4];
            assert_eq!(humla_echo_live_pull(h, b.as_mut_ptr(), 4), 0);
            humla_echo_live_free(h);
        }
    }
}

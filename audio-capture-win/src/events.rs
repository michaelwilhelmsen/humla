//! The JSON lines the sidecar prints on stdout, one event per line, in the
//! shapes `SidecarEvent` in `src-tauri/src/recording.rs` reads.

use serde_json::{json, Value};
use std::io::Write;
use std::sync::Mutex;

/// Where events go: stdout in the binary, a vector in tests.
pub trait EventSink: Send + Sync {
    fn emit(&self, event: Value);
}

/// Writes each event as one line on stdout. A closed pipe is ignored: on
/// Windows that is an error, not a signal, and the parent has gone anyway.
pub struct Stdout {
    lock: Mutex<()>,
}

impl Stdout {
    pub fn new() -> Self {
        Self { lock: Mutex::new(()) }
    }
}

impl EventSink for Stdout {
    fn emit(&self, event: Value) {
        let line = event.to_string();
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut out = std::io::stdout().lock();
        let _ = writeln!(out, "{line}");
        let _ = out.flush();
    }
}

/// A diagnostic line on stderr, which the app mirrors to its own log. Never
/// carries a device name (#174).
pub fn log(msg: &str) {
    let mut err = std::io::stderr().lock();
    let _ = writeln!(err, "{msg}");
    let _ = err.flush();
}

/// Print a one-shot answer (`status`, `request-*`) on stdout.
pub fn print_line(value: &Value) {
    Stdout::new().emit(value.clone());
}

pub fn chunk(source: &str, path: &str, start_ms: u64) -> Value {
    json!({ "event": "chunk", "source": source, "path": path, "start_ms": start_ms })
}

pub fn full_recording(source: &str, path: &str, duration_ms: u64) -> Value {
    json!({ "event": "full_recording", "source": source, "path": path, "duration_ms": duration_ms })
}

pub fn error(message: &str) -> Value {
    json!({ "event": "error", "message": message })
}

pub fn simple(name: &str) -> Value {
    json!({ "event": name })
}

pub fn diagnostic(message: &str, input_device: Option<&str>) -> Value {
    let mut v = json!({ "event": "diagnostic", "message": message });
    if let Some(d) = input_device {
        v["input_device"] = json!(d);
    }
    v
}

pub struct Heartbeat {
    pub mic_frames: u64,
    pub sys_frames: u64,
    pub chunks: u64,
    pub mic_peak: f32,
    pub sys_peak: f32,
}

pub fn heartbeat(h: &Heartbeat, input_device: Option<&str>) -> Value {
    let mut v = json!({
        "event": "heartbeat",
        "mic_frames": h.mic_frames,
        "sys_frames": h.sys_frames,
        "chunks": h.chunks,
        "mic_peak": finite(h.mic_peak as f64),
        "sys_peak": finite(h.sys_peak as f64),
    });
    if let Some(d) = input_device {
        v["input_device"] = json!(d);
    }
    v
}

/// serde_json writes NaN and infinity as `null`, which the app's `f32` /
/// `f64` fields refuse; anything non-finite goes out as 0.
pub fn finite(v: f64) -> f64 {
    if v.is_finite() {
        v
    } else {
        0.0
    }
}

/// Seconds to milliseconds, rounded to the microsecond.
pub fn millis(seconds: f64) -> f64 {
    (finite(seconds) * 1_000_000.0).round() / 1000.0
}

#[cfg(test)]
pub struct VecSink(pub Mutex<Vec<Value>>);

#[cfg(test)]
impl VecSink {
    pub fn new() -> Self {
        Self(Mutex::new(Vec::new()))
    }
    pub fn take(&self) -> Vec<Value> {
        std::mem::take(&mut *self.0.lock().unwrap())
    }
}

#[cfg(test)]
impl EventSink for VecSink {
    fn emit(&self, event: Value) {
        self.0.lock().unwrap().push(event);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn heartbeat_omits_a_missing_device() {
        let h = Heartbeat { mic_frames: 1, sys_frames: 2, chunks: 3, mic_peak: 0.5, sys_peak: f32::NAN };
        let v = heartbeat(&h, None);
        assert!(v.get("input_device").is_none());
        assert_eq!(v["sys_peak"], json!(0.0));
        let v = heartbeat(&h, Some("Headset"));
        assert_eq!(v["input_device"], json!("Headset"));
    }

    #[test]
    fn millis_rounds_to_the_microsecond() {
        assert_eq!(millis(0.0123456789), 12.346);
        assert_eq!(millis(f64::INFINITY), 0.0);
    }
}

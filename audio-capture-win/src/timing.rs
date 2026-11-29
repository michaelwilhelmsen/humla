//! Per-stream delivery timing for the `capture_timing` event, ported from
//! StreamTiming.swift. Times are seconds on one clock shared by both streams
//! (QPC on Windows); `report` makes them relative to the capture's epoch.

use crate::events::{finite, millis};
use serde_json::{json, Value};
use std::sync::Mutex;

/// A buffer landing further than this from where the previous one ended is a
/// gap (later) or an overlap (earlier) rather than jitter.
pub const DELIVERY_GAP_THRESHOLD: f64 = 0.005;
pub const MAX_JUMPS_PER_INTERVAL: usize = 64;

struct Interval {
    opened_by: String,
    start_frame: u64,
    first_stamp: f64,
    first_arrival: f64,
    stamp_from_arrival: bool,
    last_end_stamp: f64,
    last_arrival: f64,
    media_seconds: f64,
    in_rate: f64,
    out_frames: u64,
    buffers: u64,
    gaps: u64,
    gap_seconds: f64,
    max_gap_seconds: f64,
    overlaps: u64,
    overlap_seconds: f64,
    max_jitter_seconds: f64,
    jumps: Vec<(u64, f64)>,
}

struct Inner {
    intervals: Vec<Interval>,
    pending_open: Option<String>,
    frames_written: u64,
}

pub struct StreamTiming {
    inner: Mutex<Inner>,
}

impl Default for StreamTiming {
    fn default() -> Self {
        Self::new()
    }
}

impl StreamTiming {
    pub fn new() -> Self {
        Self { inner: Mutex::new(Inner { intervals: Vec::new(), pending_open: Some("start".into()), frames_written: 0 }) }
    }

    /// The next buffer opens a new interval ("resume", "device_change").
    pub fn open_interval(&self, reason: &str) {
        crate::chunker::lock(&self.inner).pending_open = Some(reason.to_string());
    }

    /// One buffer that reached the writers. `stamp` is its first frame's time,
    /// `None` when the device gave none; `out_frames` the 16 kHz frames it added.
    pub fn note(&self, stamp: Option<f64>, arrival: f64, in_frames: u64, in_rate: f64, out_frames: u64) {
        let duration = if in_rate > 0.0 { in_frames as f64 / in_rate } else { 0.0 };
        let at = stamp.unwrap_or(arrival);
        let mut s = crate::chunker::lock(&self.inner);
        let start_frame = s.frames_written;
        s.frames_written += out_frames;
        if let Some(reason) = s.pending_open.take() {
            s.intervals.push(Interval {
                opened_by: reason,
                start_frame,
                first_stamp: at,
                first_arrival: arrival,
                stamp_from_arrival: stamp.is_none(),
                last_end_stamp: at + duration,
                last_arrival: arrival,
                media_seconds: duration,
                in_rate,
                out_frames,
                buffers: 1,
                gaps: 0,
                gap_seconds: 0.0,
                max_gap_seconds: 0.0,
                overlaps: 0,
                overlap_seconds: 0.0,
                max_jitter_seconds: 0.0,
                jumps: Vec::new(),
            });
            return;
        }
        let Some(cur) = s.intervals.last_mut() else { return };
        let jump = at - cur.last_end_stamp;
        if jump > DELIVERY_GAP_THRESHOLD {
            cur.gaps += 1;
            cur.gap_seconds += jump;
            cur.max_gap_seconds = cur.max_gap_seconds.max(jump);
        } else if jump < -DELIVERY_GAP_THRESHOLD {
            cur.overlaps += 1;
            cur.overlap_seconds -= jump;
        } else {
            cur.max_jitter_seconds = cur.max_jitter_seconds.max(jump.abs());
        }
        if jump.abs() > DELIVERY_GAP_THRESHOLD && cur.jumps.len() < MAX_JUMPS_PER_INTERVAL {
            cur.jumps.push((start_frame, jump));
        }
        cur.last_end_stamp = at + duration;
        cur.last_arrival = arrival;
        cur.media_seconds += duration;
        cur.in_rate = in_rate;
        cur.out_frames += out_frames;
        cur.buffers += 1;
    }

    /// Frames a resampler released after the buffer that fed them was noted.
    pub fn add_out_frames(&self, n: u64) {
        let mut s = crate::chunker::lock(&self.inner);
        s.frames_written += n;
        if let Some(cur) = s.intervals.last_mut() {
            cur.out_frames += n;
        }
    }

    pub fn report(&self, source: &str, epoch: f64) -> Value {
        let s = crate::chunker::lock(&self.inner);
        let intervals: Vec<Value> = s
            .intervals
            .iter()
            .map(|i| {
                json!({
                    "opened_by": i.opened_by,
                    "start_frame": i.start_frame,
                    "first_stamp_ms": millis(i.first_stamp - epoch),
                    "first_arrival_ms": millis(i.first_arrival - epoch),
                    "stamp_from_arrival": i.stamp_from_arrival,
                    "last_end_stamp_ms": millis(i.last_end_stamp - epoch),
                    "last_arrival_ms": millis(i.last_arrival - epoch),
                    "media_ms": millis(i.media_seconds),
                    "in_rate": finite(i.in_rate),
                    "out_frames": i.out_frames,
                    "buffers": i.buffers,
                    "gaps": i.gaps,
                    "gap_ms": millis(i.gap_seconds),
                    "max_gap_ms": millis(i.max_gap_seconds),
                    "overlaps": i.overlaps,
                    "overlap_ms": millis(i.overlap_seconds),
                    "max_jitter_ms": millis(i.max_jitter_seconds),
                    "jumps": i.jumps.iter().map(|(f, s)| json!([f, millis(*s)])).collect::<Vec<_>>(),
                })
            })
            .collect();
        json!({ "source": source, "frames_written": s.frames_written, "intervals": intervals })
    }
}

/// One device's latency and clocking. Field names follow the app's
/// `DeviceTiming`; Windows has no HAL transport code or clock domain to give.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct DeviceTiming {
    pub nominal_rate: Option<f64>,
    pub latency_frames: Option<u64>,
    pub buffer_frames: Option<u64>,
}

impl DeviceTiming {
    pub fn to_json(&self) -> Value {
        let mut v = json!({});
        if let Some(r) = self.nominal_rate {
            v["nominal_rate"] = json!(finite(r));
        }
        if let Some(l) = self.latency_frames {
            v["latency_frames"] = json!(l);
        }
        if let Some(b) = self.buffer_frames {
            v["buffer_frames"] = json!(b);
        }
        v
    }
}

pub fn capture_timing(streams: Vec<Value>, input: Option<&DeviceTiming>, output: Option<&DeviceTiming>) -> Value {
    let mut devices = json!({});
    if let Some(d) = input {
        devices["input"] = d.to_json();
    }
    if let Some(d) = output {
        devices["output"] = d.to_json();
    }
    json!({
        "event": "capture_timing",
        "version": 1,
        "gap_threshold_ms": millis(DELIVERY_GAP_THRESHOLD),
        "streams": streams,
        "devices": devices,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn intervals_gaps_and_jumps() {
        let t = StreamTiming::new();
        // 10 ms buffers at 48 kHz, 160 frames each at 16 kHz.
        t.note(Some(10.0), 10.001, 480, 48_000.0, 160);
        t.note(Some(10.010), 10.011, 480, 48_000.0, 160);
        t.note(Some(10.050), 10.051, 480, 48_000.0, 160); // 30 ms gap
        t.open_interval("resume");
        t.note(None, 20.0, 480, 48_000.0, 160);
        let r = t.report("mic", 9.0);
        assert_eq!(r["frames_written"], 640);
        let i = r["intervals"].as_array().unwrap();
        assert_eq!(i.len(), 2);
        assert_eq!(i[0]["opened_by"], "start");
        assert_eq!(i[0]["first_stamp_ms"], 1000.0);
        assert_eq!(i[0]["gaps"], 1);
        assert_eq!(i[0]["gap_ms"], 30.0);
        assert_eq!(i[0]["jumps"], json!([[320, 30.0]]));
        assert_eq!(i[0]["buffers"], 3);
        assert_eq!(i[1]["opened_by"], "resume");
        assert_eq!(i[1]["stamp_from_arrival"], true);
        assert_eq!(i[1]["start_frame"], 480);
    }

    #[test]
    fn event_shape() {
        let t = StreamTiming::new();
        let input = DeviceTiming { nominal_rate: Some(48_000.0), latency_frames: Some(480), buffer_frames: None };
        let v = capture_timing(vec![t.report("mic", 0.0)], Some(&input), None);
        assert_eq!(v["event"], "capture_timing");
        assert_eq!(v["gap_threshold_ms"], 5.0);
        assert_eq!(v["devices"]["input"]["latency_frames"], 480);
        assert!(v["devices"].get("output").is_none());
        assert!(v["devices"]["input"].get("buffer_frames").is_none());
    }
}

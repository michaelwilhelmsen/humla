//! WASAPI streams: the mic from the default capture endpoint, system audio by
//! loopback of the default render endpoint. Each runs on its own thread,
//! event-driven in shared mode, at the device's mix format, and follows the
//! default device when it changes or disappears.

use crate::chunker::lock;
use crate::convert::{to_mono, Downmix, SampleFormat};
use crate::events;
use crate::pipeline::Source;
use crate::session::{hns_to_secs, Backend, Control, Msg, StreamCtx};
use crate::timeline::Timeline;
use crate::timing::DeviceTiming;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use wasapi::{
    initialize_mta, AudioCaptureClient, AudioClient, DeviceEnumerator, DeviceEventCallbacks, Direction, Handle, Role,
    SampleType, StreamMode, WasapiError,
};
use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};
use windows::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED};

const E_ACCESSDENIED: u32 = 0x8007_0005;
/// 100 ms of device buffer; packets still arrive every engine period.
const BUFFER_HNS: i64 = 1_000_000;
/// Silence is only synthesised this far behind the clock, so a packet that is
/// merely late is never overwritten.
const FILL_MARGIN: i64 = 3_000_000;
const RETRY: i64 = 20_000_000;

pub struct Windows;

pub fn qpc_hns() -> i64 {
    static FREQ: OnceLock<i64> = OnceLock::new();
    let freq = *FREQ.get_or_init(|| {
        let mut f = 0i64;
        let _ = unsafe { QueryPerformanceFrequency(&mut f) };
        f.max(1)
    });
    let mut c = 0i64;
    let _ = unsafe { QueryPerformanceCounter(&mut c) };
    (c as i128 * 10_000_000 / freq as i128) as i64
}

impl Backend for Windows {
    fn now(&self) -> i64 {
        qpc_hns()
    }

    fn spawn_stream(&self, ctx: StreamCtx) {
        let name = format!("capture-{}", ctx.source.name());
        let spawned = std::thread::Builder::new().name(name).spawn(move || {
            let done = ctx.done.clone();
            run_stream(ctx);
            let _ = done.send(());
        });
        if let Err(e) = spawned {
            events::log(&format!("capture: could not start a stream thread: {e}"));
        }
    }

    /// Idle system sleep only, never the display. Held by the calling (main)
    /// thread until released or the process exits.
    fn hold_awake(&self) {
        if unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) }.0 == 0 {
            events::log("power: SetThreadExecutionState failed");
        }
    }

    fn release_awake(&self) {
        unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
    }
}

fn hresult(e: &WasapiError) -> Option<u32> {
    match e {
        WasapiError::Windows(w) | WasapiError::RegisterNotifications(w) => Some(w.code().0 as u32),
        _ => None,
    }
}

fn direction(source: Source) -> Direction {
    match source {
        Source::Mic => Direction::Capture,
        Source::Sys => Direction::Render,
    }
}

struct Device {
    client: AudioClient,
    capture: AudioCaptureClient,
    event: Handle,
    format: SampleFormat,
    channels: usize,
    rate: u32,
    block_align: usize,
    name: Option<String>,
    timing: DeviceTiming,
}

/// Open and initialise the current default endpoint for `source`. The
/// stream is not started.
fn open(source: Source) -> Result<Device, WasapiError> {
    let enumerator = DeviceEnumerator::new()?;
    let device = enumerator.get_default_device(direction(source))?;
    let name = match source {
        Source::Mic => device.get_friendlyname().ok(),
        Source::Sys => None,
    };
    let mut client = device.get_iaudioclient()?;
    let mix = client.get_mixformat()?;
    let format = match (mix.get_subformat()?, mix.get_bitspersample()) {
        (SampleType::Float, 32) => SampleFormat::F32,
        (SampleType::Int, bits @ (16 | 24 | 32)) => SampleFormat::Int { bits },
        _ => return Err(WasapiError::UnsupportedFormat),
    };
    let mode = StreamMode::EventsShared { autoconvert: false, buffer_duration_hns: BUFFER_HNS };
    client.initialize_client(&mix, Direction::Capture, mode, None)?;
    let event = client.set_get_eventhandle()?;
    let capture = client.get_audiocaptureclient()?;
    let rate = mix.get_samplespersec();
    let timing = DeviceTiming {
        nominal_rate: Some(rate as f64),
        latency_frames: client.get_stream_latency().ok().map(|hns| (hns.max(0) as u128 * rate as u128 / 10_000_000) as u64),
        buffer_frames: client.get_buffer_size().ok().map(u64::from),
    };
    Ok(Device {
        client,
        capture,
        event,
        format,
        channels: mix.get_nchannels() as usize,
        rate,
        block_align: mix.get_blockalign() as usize,
        name,
        timing,
    })
}

fn default_input_name() -> Option<String> {
    DeviceEnumerator::new().ok()?.get_default_device(Direction::Capture).ok()?.get_friendlyname().ok()
}

/// `status`: "denied" when Windows' microphone privacy setting refuses the
/// endpoint, else "granted" (no microphone at all is not a permission).
pub fn microphone_status() -> &'static str {
    let _ = initialize_mta();
    match open(Source::Mic) {
        Err(e) if hresult(&e) == Some(E_ACCESSDENIED) => "denied",
        _ => "granted",
    }
}

fn open_failure(source: Source, e: &WasapiError) -> String {
    match (source, hresult(e)) {
        (Source::Mic, Some(E_ACCESSDENIED)) => {
            "mic engine: microphone access is off in Windows Settings → Privacy & security → Microphone".into()
        }
        (Source::Mic, _) => format!("mic engine: {e}"),
        (Source::Sys, _) => format!("system audio: {e}"),
    }
}

struct Stream {
    ctx: StreamCtx,
    device: Option<Device>,
    timeline: Option<Timeline>,
    /// Where the next segment's frame 0 sits: the epoch, then each resume.
    anchor: i64,
    paused: bool,
    started: bool,
    failure_reported: bool,
    retry_at: i64,
    downmix: Downmix,
    bytes: Vec<u8>,
}

fn run_stream(ctx: StreamCtx) {
    let _ = initialize_mta();
    let source = ctx.source;
    let changed = Arc::new(AtomicBool::new(false));
    let enumerator = DeviceEnumerator::new().ok();
    let _registration = enumerator.as_ref().and_then(|en| {
        let flag = changed.clone();
        let want = direction(source);
        let mut callbacks = DeviceEventCallbacks::new();
        callbacks.set_default_device_callback(move |dir, role, _id| {
            if dir == want && role == Role::Console {
                flag.store(true, Ordering::SeqCst);
            }
        });
        en.register_notification_callback(callbacks).ok()
    });
    let anchor = ctx.epoch;
    let mut s = Stream {
        ctx,
        device: None,
        timeline: None,
        anchor,
        paused: false,
        started: false,
        failure_reported: false,
        retry_at: 0,
        downmix: Downmix::Average,
        bytes: Vec::new(),
    };
    loop {
        while let Ok(c) = s.ctx.controls.try_recv() {
            match c {
                Control::Pause(t) => s.pause(t),
                Control::Resume(t) => s.resume(t),
                Control::Stop(t) => {
                    if !s.paused {
                        s.cut(t);
                    }
                    s.close_device();
                    lock(&s.ctx.pipeline).flush();
                    return;
                }
            }
        }
        if s.paused {
            std::thread::sleep(Duration::from_millis(20));
            continue;
        }
        let now = qpc_hns();
        let flagged = changed.swap(false, Ordering::SeqCst);
        if s.device.is_none() || flagged {
            if flagged || now >= s.retry_at {
                s.reopen(now);
            }
            if s.device.is_none() {
                std::thread::sleep(Duration::from_millis(50));
                continue;
            }
        }
        let _ = s.device.as_ref().map(|d| d.event.wait_for_event(50));
        if let Err(e) = s.drain(None) {
            events::log(&format!("{}: stream lost ({e}); reopening", source.name()));
            s.close_device();
            s.retry_at = 0;
            continue;
        }
        s.fill_idle(qpc_hns() - FILL_MARGIN);
    }
}

impl Stream {
    fn close_device(&mut self) {
        if let Some(d) = self.device.take() {
            let _ = d.client.stop_stream();
        }
    }

    fn reopen(&mut self, now: i64) {
        let source = self.ctx.source;
        let had_device = self.device.is_some();
        if had_device {
            let _ = self.drain(None);
            self.close_device();
        }
        let d = match open(source) {
            Ok(d) => d,
            Err(e) => {
                if !self.failure_reported {
                    self.failure_reported = true;
                    if source == Source::Mic {
                        *lock(&self.ctx.input_device) = default_input_name();
                    }
                    self.ctx.sink.emit(events::error(&open_failure(source, &e)));
                } else {
                    events::log(&format!("{}: reopen failed: {e}", source.name()));
                }
                self.retry_at = now + RETRY;
                return;
            }
        };
        if let Err(e) = d.client.start_stream() {
            events::log(&format!("{}: start failed: {e}", source.name()));
            self.retry_at = now + RETRY;
            return;
        }
        self.downmix = Downmix::for_source(source == Source::Mic, d.channels);
        let continuing = self.timeline.is_some();
        match self.timeline.as_mut() {
            Some(t) => t.change_rate(d.rate),
            None => {
                let mut t = Timeline::new(d.rate);
                t.anchor_at(self.anchor);
                self.timeline = Some(t);
            }
        }
        {
            let mut p = lock(&self.ctx.pipeline);
            p.set_input_rate(d.rate);
            if continuing {
                p.timing.open_interval("device_change");
            }
        }
        *lock(&self.ctx.device_timing) = Some(d.timing.clone());
        if source == Source::Mic {
            *lock(&self.ctx.input_device) = d.name.clone();
            let message = if continuing {
                Some("Audio input device changed; microphone capture resumed.")
            } else if self.failure_reported {
                Some("Microphone capture started.")
            } else {
                None
            };
            if let Some(m) = message {
                self.ctx.sink.emit(events::diagnostic(m, d.name.as_deref()));
            }
        } else if continuing {
            events::log("sys: default output changed; loopback moved to it");
        }
        self.failure_reported = false;
        self.device = Some(d);
    }

    /// Read every waiting packet, keeping nothing at or after `limit`.
    fn drain(&mut self, limit: Option<i64>) -> Result<(), WasapiError> {
        loop {
            let Some(d) = self.device.as_ref() else { return Ok(()) };
            let frames = d.capture.get_next_packet_size()?.unwrap_or(0) as usize;
            if frames == 0 {
                return Ok(());
            }
            self.bytes.resize(frames * d.block_align, 0);
            let (got, info) = d.capture.read_from_device(&mut self.bytes)?;
            if got == 0 {
                return Ok(());
            }
            let arrival = qpc_hns();
            let rate = d.rate;
            let mono = to_mono(&self.bytes[..got as usize * d.block_align], d.format, d.channels, self.downmix);
            let stamp = (!info.flags.timestamp_error && info.timestamp != 0).then_some(info.timestamp as i64);
            let Some(t) = self.timeline.as_mut() else { return Ok(()) };
            let fill_at = t.end().unwrap_or(arrival);
            let plan = t.place(stamp, arrival, mono.len() as u64, limit);
            let mut p = lock(&self.ctx.pipeline);
            push_silence(&mut p, plan.fill, rate, fill_at, arrival);
            let from = plan.skip as usize;
            let to = from + plan.take as usize;
            if to > from {
                let at = stamp.map(|s| hns_to_secs(s + (plan.skip as i64 * 10_000_000 / rate as i64)));
                p.push(&mono[from..to], at, hns_to_secs(arrival), false);
            }
            drop(p);
            if !self.started {
                self.started = true;
                let _ = self.ctx.main.send(Msg::Started);
            }
        }
    }

    fn fill_idle(&mut self, until: i64) {
        let Some(t) = self.timeline.as_mut() else { return };
        let Some(from) = t.end() else { return };
        let rate = t.rate();
        let n = t.fill_to(until);
        if n > 0 {
            push_silence(&mut lock(&self.ctx.pipeline), n, rate, from, qpc_hns());
        }
    }

    /// End the current segment exactly at `t`.
    fn cut(&mut self, t: i64) {
        if let Err(e) = self.drain(Some(t)) {
            events::log(&format!("{}: read at cut failed: {e}", self.ctx.source.name()));
        }
        self.fill_idle(t);
    }

    fn pause(&mut self, t: i64) {
        if self.paused {
            return;
        }
        self.cut(t);
        if let Some(d) = self.device.as_ref() {
            let _ = d.client.stop_stream();
            let _ = d.client.reset_stream();
        }
        if let Some(tl) = self.timeline.as_mut() {
            tl.release();
        }
        self.paused = true;
    }

    fn resume(&mut self, t: i64) {
        if !self.paused {
            return;
        }
        self.paused = false;
        self.anchor = t;
        if let Some(tl) = self.timeline.as_mut() {
            tl.anchor_at(t);
        }
        if let Some(d) = self.device.as_ref() {
            if let Err(e) = d.client.start_stream() {
                events::log(&format!("{}: restart after pause failed: {e}", self.ctx.source.name()));
                self.close_device();
                self.retry_at = 0;
            }
        }
    }
}

/// `frames` of silence at `rate`, starting at clock time `at`.
fn push_silence(p: &mut crate::pipeline::StreamPipeline, frames: u64, rate: u32, at: i64, arrival: i64) {
    let mut left = frames;
    let mut at = at;
    let zeros = vec![0.0f32; rate as usize];
    while left > 0 {
        let n = left.min(rate as u64) as usize;
        p.push(&zeros[..n], Some(hns_to_secs(at)), hns_to_secs(arrival), true);
        at += n as i64 * 10_000_000 / rate as i64;
        left -= n as u64;
    }
}

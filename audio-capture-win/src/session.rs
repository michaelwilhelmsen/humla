//! A live capture: two stream threads, the stdin control channel, the
//! heartbeat, and the stop sequence. The platform supplies the streams
//! through [`Backend`]; this part is the same on every OS.
//!
//! Stdin carries one command per line (`pause`, `resume`, `stop`). End of
//! input means the parent is gone, and is handled as `stop`.

use crate::chunker::{lock, ChunkWriter, SharedStats, Stats};
use crate::cli::{parse_command, Command, SysSource};
use crate::echo::LiveEcho;
use crate::events::{self, EventSink, Heartbeat};
use crate::pipeline::{Source, StreamPipeline};
use crate::timing::{self, DeviceTiming, StreamTiming};
use std::io::BufRead;
use std::path::Path;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const HEARTBEAT: Duration = Duration::from_secs(2);
const STOP_GRACE: Duration = Duration::from_secs(3);

/// A transition for a stream thread, stamped with the clock time (100 ns
/// units) it takes effect at, so both streams cut at the same instant.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Control {
    Pause(i64),
    Resume(i64),
    Stop(i64),
}

pub enum Msg {
    Command(Command),
    InputClosed,
    /// A stream delivered its first audio.
    Started,
}

/// What a stream thread is handed.
pub struct StreamCtx {
    pub source: Source,
    pub pipeline: Arc<Mutex<StreamPipeline>>,
    pub controls: Receiver<Control>,
    /// Clock time both streams' frame 0 is placed at.
    pub epoch: i64,
    pub sink: Arc<dyn EventSink>,
    pub main: Sender<Msg>,
    /// The mic's device name for the heartbeat; display only (#174).
    pub input_device: Arc<Mutex<Option<String>>>,
    pub device_timing: Arc<Mutex<Option<DeviceTiming>>>,
    /// Signalled when the thread has finished with the pipeline.
    pub done: Sender<()>,
}

pub trait Backend {
    /// The shared clock, in 100 ns units.
    fn now(&self) -> i64;
    fn spawn_stream(&self, ctx: StreamCtx);
    fn hold_awake(&self) {}
    fn release_awake(&self) {}
}

struct Stream {
    pipeline: Arc<Mutex<StreamPipeline>>,
    controls: Sender<Control>,
    done: Receiver<()>,
    device_timing: Arc<Mutex<Option<DeviceTiming>>>,
}

pub fn hns_to_secs(t: i64) -> f64 {
    t as f64 / 10_000_000.0
}

/// Returns the exit code.
pub fn run(
    out: &Path,
    sys: SysSource,
    keep_awake: bool,
    live_echo: bool,
    backend: &dyn Backend,
    stdin: Box<dyn BufRead + Send>,
    sink: Arc<dyn EventSink>,
) -> i32 {
    let _ = std::fs::create_dir_all(out);
    let stats: SharedStats = Arc::new(Mutex::new(Stats::default()));
    let input_device: Arc<Mutex<Option<String>>> = Arc::default();
    let (main_tx, main_rx) = mpsc::channel::<Msg>();
    let epoch = backend.now();

    // Off without a system stream or with `--no-live-echo`.
    let echo = (live_echo && sys == SysSource::Loopback)
        .then(|| {
            let echo = LiveEcho::start(ChunkWriter::new(Source::Mic.name(), out, sink.clone(), stats.clone()));
            if echo.is_none() {
                events::log("live echo: unavailable, chunking the raw mic");
            }
            echo
        })
        .flatten();

    let start = |source: Source| -> Stream {
        let pipeline = match &echo {
            Some(e) => StreamPipeline::with_echo(source, out, sink.clone(), stats.clone(), e.clone()),
            None => StreamPipeline::new(source, out, sink.clone(), stats.clone()),
        };
        let pipeline = Arc::new(Mutex::new(pipeline));
        let (ctl_tx, ctl_rx) = mpsc::channel();
        let (done_tx, done_rx) = mpsc::channel();
        let device_timing: Arc<Mutex<Option<DeviceTiming>>> = Arc::default();
        backend.spawn_stream(StreamCtx {
            source,
            pipeline: pipeline.clone(),
            controls: ctl_rx,
            epoch,
            sink: sink.clone(),
            main: main_tx.clone(),
            input_device: input_device.clone(),
            device_timing: device_timing.clone(),
            done: done_tx,
        });
        Stream { pipeline, controls: ctl_tx, done: done_rx, device_timing }
    };
    let mic = start(Source::Mic);
    let sys = match sys {
        SysSource::Loopback => Some(start(Source::Sys)),
        SysSource::None => None,
    };
    let streams: Vec<&Stream> = std::iter::once(&mic).chain(sys.as_ref()).collect();

    {
        let tx = main_tx.clone();
        std::thread::spawn(move || {
            let mut stdin = stdin;
            let mut line = String::new();
            loop {
                line.clear();
                match stdin.read_line(&mut line) {
                    Ok(0) | Err(_) => {
                        let _ = tx.send(Msg::InputClosed);
                        return;
                    }
                    Ok(_) => {
                        if let Some(c) = parse_command(&line) {
                            if tx.send(Msg::Command(c)).is_err() {
                                return;
                            }
                        }
                    }
                }
            }
        });
    }
    drop(main_tx);

    let send_all = |c: Control| {
        for s in &streams {
            let _ = s.controls.send(c);
        }
    };
    let mut paused = false;
    let mut awake = false;
    let mut next_beat = Instant::now() + HEARTBEAT;
    loop {
        let wait = next_beat.saturating_duration_since(Instant::now());
        match main_rx.recv_timeout(wait) {
            Ok(Msg::Command(Command::Pause)) if !paused => {
                paused = true;
                send_all(Control::Pause(backend.now()));
                sink.emit(events::simple("paused"));
            }
            Ok(Msg::Command(Command::Resume)) if paused => {
                paused = false;
                for s in &streams {
                    lock(&s.pipeline).timing.open_interval("resume");
                }
                send_all(Control::Resume(backend.now()));
                sink.emit(events::simple("resumed"));
            }
            Ok(Msg::Command(Command::Pause | Command::Resume)) => {}
            Ok(Msg::Command(Command::Stop)) | Ok(Msg::InputClosed) | Err(RecvTimeoutError::Disconnected) => break,
            Ok(Msg::Started) => {
                if keep_awake && !awake {
                    backend.hold_awake();
                    awake = true;
                }
            }
            Err(RecvTimeoutError::Timeout) => {
                beat(&stats, &input_device, sink.as_ref());
                next_beat = Instant::now() + HEARTBEAT;
            }
        }
    }

    send_all(Control::Stop(backend.now()));
    let deadline = Instant::now() + STOP_GRACE;
    for s in &streams {
        let left = deadline.saturating_duration_since(Instant::now());
        if s.done.recv_timeout(left).is_err() {
            events::log("capture: a stream did not finish in time; closing its files anyway");
        }
    }
    for s in &streams {
        lock(&s.pipeline).flush();
    }
    // Flushes the cleaned mic into its chunk writer, which closes below.
    if let Some(e) = &echo {
        events::log(&format!("live echo: {}", e.finish()));
    }
    // Order as the Swift sidecar: both full recordings, then both last chunks.
    lock(&mic.pipeline).close_full();
    if let Some(s) = &sys {
        lock(&s.pipeline).close_full();
    }
    lock(&mic.pipeline).close_chunks();
    if let Some(s) = &sys {
        lock(&s.pipeline).close_chunks();
    }
    if awake {
        backend.release_awake();
    }
    let epoch_s = hns_to_secs(epoch);
    let mic_report = lock(&mic.pipeline).timing.report("mic", epoch_s);
    let sys_report = match &sys {
        Some(s) => lock(&s.pipeline).timing.report("sys", epoch_s),
        None => StreamTiming::new().report("sys", epoch_s),
    };
    let input = lock(&mic.device_timing).clone();
    let output = sys.as_ref().and_then(|s| lock(&s.device_timing).clone());
    sink.emit(timing::capture_timing(vec![mic_report, sys_report], input.as_ref(), output.as_ref()));
    sink.emit(events::simple("stopped"));
    let late_mic = lock(&mic.pipeline).late_writes();
    let late_sys = sys.as_ref().map(|s| lock(&s.pipeline).late_writes()).unwrap_or(0);
    if late_mic + late_sys > 0 {
        events::log(&format!(
            "capture timing: {late_mic} mic / {late_sys} sys buffer(s) reached a full-recording writer after it closed; dropped"
        ));
    }
    0
}

fn beat(stats: &SharedStats, input_device: &Mutex<Option<String>>, sink: &dyn EventSink) {
    let h = {
        let mut s = lock(stats);
        let h = Heartbeat {
            mic_frames: s.mic_frames,
            sys_frames: s.sys_frames,
            chunks: s.chunks,
            mic_peak: s.mic_peak,
            sys_peak: s.sys_peak,
        };
        s.mic_peak = 0.0;
        s.sys_peak = 0.0;
        h
    };
    let device = lock(input_device).clone();
    sink.emit(events::heartbeat(&h, device.as_deref()));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::VecSink;
    use crate::testutil::{tempdir, tone};
    use serde_json::Value;
    use std::io::Cursor;

    /// Delivers three seconds of tone at 48 kHz up front, then waits for Stop.
    struct Fake;

    impl Backend for Fake {
        fn now(&self) -> i64 {
            0
        }
        fn spawn_stream(&self, ctx: StreamCtx) {
            {
                let mut p = lock(&ctx.pipeline);
                p.set_input_rate(16_000);
                p.push(&tone(0.5, 48_000), Some(0.0), 0.0, false);
            }
            *lock(&ctx.device_timing) =
                Some(DeviceTiming { nominal_rate: Some(48_000.0), latency_frames: None, buffer_frames: Some(4800) });
            let _ = ctx.main.send(Msg::Started);
            std::thread::spawn(move || {
                while let Ok(c) = ctx.controls.recv() {
                    if let Control::Stop(_) = c {
                        break;
                    }
                }
                let _ = ctx.done.send(());
            });
        }
    }

    fn kinds(ev: &[Value]) -> Vec<String> {
        ev.iter()
            .map(|e| match e["source"].as_str() {
                Some(s) => format!("{}:{s}", e["event"].as_str().unwrap()),
                None => e["event"].as_str().unwrap().to_string(),
            })
            .collect()
    }

    #[test]
    fn stop_closes_everything_in_the_swift_order() {
        let dir = tempdir("session");
        let sink = Arc::new(VecSink::new());
        let input = Box::new(Cursor::new(b"pause\npause\nresume\nstop\n".to_vec()));
        assert_eq!(run(&dir, SysSource::Loopback, true, false, &Fake, input, sink.clone()), 0);
        let ev = sink.take();
        assert_eq!(
            kinds(&ev),
            [
                "paused",
                "resumed",
                "full_recording:mic",
                "full_recording:sys",
                "chunk:mic",
                "chunk:sys",
                "capture_timing",
                "stopped"
            ]
        );
        let t = &ev[6];
        assert_eq!(t["streams"][0]["source"], "mic");
        assert_eq!(t["streams"][1]["frames_written"], 48_000);
        assert_eq!(t["devices"]["output"]["buffer_frames"], 4800);
    }

    /// Delivers `mic` and `sys` at 16 kHz block by block, the system stream two
    /// blocks behind, as both arrive while recording.
    struct Scripted {
        mic: Vec<f32>,
        sys: Vec<f32>,
        waiting: Mutex<Option<StreamCtx>>,
    }

    impl Scripted {
        fn wait_for_stop(ctx: StreamCtx) {
            let _ = ctx.main.send(Msg::Started);
            std::thread::spawn(move || {
                while let Ok(c) = ctx.controls.recv() {
                    if let Control::Stop(_) = c {
                        break;
                    }
                }
                let _ = ctx.done.send(());
            });
        }
    }

    impl Backend for Scripted {
        fn now(&self) -> i64 {
            0
        }
        fn spawn_stream(&self, ctx: StreamCtx) {
            lock(&ctx.pipeline).set_input_rate(16_000);
            if ctx.source == Source::Mic {
                *lock(&self.waiting) = Some(ctx);
                return;
            }
            let mic = lock(&self.waiting).take().expect("the mic starts first");
            let block = crate::pipeline::VAD_BLOCK;
            let late = 2 * block;
            let mut at = 0;
            while at < self.mic.len() {
                let next = (at + block).min(self.mic.len());
                lock(&mic.pipeline).push(&self.mic[at..next], None, 0.0, false);
                let (from, to) = (at.saturating_sub(late), next.saturating_sub(late));
                if to > from {
                    lock(&ctx.pipeline).push(&self.sys[from..to], None, 0.0, false);
                }
                at = next;
            }
            let from = self.mic.len().saturating_sub(late);
            lock(&ctx.pipeline).push(&self.sys[from..], None, 0.0, false);
            Self::wait_for_stop(mic);
            Self::wait_for_stop(ctx);
        }
    }

    fn energy(v: &[i16]) -> f64 {
        v.iter().map(|&x| (x as f64) * (x as f64)).sum()
    }

    #[test]
    fn live_echo_cleans_the_mic_chunks_and_keeps_the_full_mic_raw() {
        let s = echo_probe::synth::scenario(&echo_probe::synth::ScenarioConfig {
            dur_s: 30.0,
            lag_ms: 60.0,
            near_db: -60.0,
            ..Default::default()
        });
        let backend = Scripted { mic: s.mic.clone(), sys: s.sys.clone(), waiting: Mutex::default() };
        let dir = tempdir("session-echo");
        let sink = Arc::new(VecSink::new());
        let input = Box::new(Cursor::new(b"stop\n".to_vec()));
        assert_eq!(run(&dir, SysSource::Loopback, false, true, &backend, input, sink.clone()), 0);
        let ev = sink.take();
        let path = |e: &Value| std::path::PathBuf::from(e["path"].as_str().unwrap());

        let full = ev.iter().find(|e| e["event"] == "full_recording" && e["source"] == "mic").unwrap();
        let (_, full) = crate::wav::read_i16_mono(&path(full));
        let raw: Vec<i16> = s.mic.iter().map(|&v| crate::wav::to_i16(v)).collect();
        assert_eq!(full.len(), raw.len());
        let change = 10.0 * (energy(&full) / energy(&raw)).log10();
        assert!(change.abs() < 0.5, "the full mic changed by {change:.2} dB");

        // The chunks laid back on the take's timeline, silent where none was kept.
        let mut chunks = vec![0i16; full.len()];
        for e in ev.iter().filter(|e| e["event"] == "chunk" && e["source"] == "mic") {
            let at = e["start_ms"].as_u64().unwrap() as usize * 16;
            for (k, v) in crate::wav::read_i16_mono(&path(e)).1.into_iter().enumerate() {
                if let Some(slot) = chunks.get_mut(at + k) {
                    *slot = v;
                }
            }
        }
        let tail = full.len() / 2;
        let removed = 10.0 * (energy(&full[tail..]) / energy(&chunks[tail..]).max(1.0)).log10();
        assert!(removed > 20.0, "{removed:.1} dB removed from the mic chunks' second half");
    }

    #[test]
    fn without_live_echo_the_mic_chunks_are_the_raw_mic() {
        let s = echo_probe::synth::scenario(&echo_probe::synth::ScenarioConfig {
            dur_s: 10.0,
            lag_ms: 60.0,
            near_db: -60.0,
            ..Default::default()
        });
        let backend = Scripted { mic: s.mic.clone(), sys: s.sys.clone(), waiting: Mutex::default() };
        let dir = tempdir("session-no-echo");
        let sink = Arc::new(VecSink::new());
        let input = Box::new(Cursor::new(b"stop\n".to_vec()));
        assert_eq!(run(&dir, SysSource::Loopback, false, false, &backend, input, sink.clone()), 0);
        let ev = sink.take();
        let chunks: Vec<i16> = ev
            .iter()
            .filter(|e| e["event"] == "chunk" && e["source"] == "mic")
            .flat_map(|e| crate::wav::read_i16_mono(std::path::Path::new(e["path"].as_str().unwrap())).1)
            .collect();
        let raw: Vec<i16> = s.mic.iter().map(|&v| crate::wav::to_i16(v)).collect();
        let kept = 10.0 * (energy(&chunks) / energy(&raw)).log10();
        assert!(kept > -1.0, "{kept:.1} dB");
    }

    #[test]
    fn closed_stdin_stops_like_stop() {
        let dir = tempdir("session-eof");
        let sink = Arc::new(VecSink::new());
        let input = Box::new(Cursor::new(Vec::new()));
        assert_eq!(run(&dir, SysSource::None, false, true, &Fake, input, sink.clone()), 0);
        let ev = sink.take();
        assert_eq!(kinds(&ev), ["full_recording:mic", "chunk:mic", "capture_timing", "stopped"]);
        assert_eq!(ev[2]["streams"][1]["source"], "sys");
        assert_eq!(ev[2]["streams"][1]["frames_written"], 0);
        assert!(ev[2]["devices"].get("output").is_none());
    }
}

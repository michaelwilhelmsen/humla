//! Cancels the system audio's echo out of the mic before it is cut into chunks
//! for transcription, so the far end's voice doesn't land under "You" (#257).
//! The full mic recording stays raw. The canceller runs on a thread of its
//! own, as the Swift sidecar's `LiveEcho` runs on a queue of its own, so the
//! stream threads never wait on it.

use crate::chunker::ChunkWriter;
use crate::pipeline::VAD_BLOCK;
use crate::wav::TARGET_RATE;
use humla_echo_live::Live;
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::Arc;

/// Where the cleaned mic goes: the mic's chunk writer.
pub trait Blocks: Send + 'static {
    fn write(&mut self, block: &[f32]);
    fn close(&mut self);
}

impl Blocks for ChunkWriter {
    fn write(&mut self, block: &[f32]) {
        ChunkWriter::write(self, block);
    }
    fn close(&mut self) {
        ChunkWriter::close(self);
    }
}

enum Msg {
    Mic(Vec<f32>),
    Sys(Vec<f32>),
    Finish(Sender<String>),
    Close(Sender<()>),
}

pub struct LiveEcho {
    tx: Sender<Msg>,
}

impl LiveEcho {
    /// `None` when its thread can't be started; the mic is then chunked raw.
    pub fn start(out: impl Blocks) -> Option<Arc<Self>> {
        let (tx, rx) = mpsc::channel();
        std::thread::Builder::new()
            .name("live-echo".into())
            .spawn(move || work(rx, out))
            .ok()?;
        Some(Arc::new(Self { tx }))
    }

    pub fn push_mic(&self, samples: &[f32]) {
        let _ = self.tx.send(Msg::Mic(samples.to_vec()));
    }

    pub fn push_sys(&self, samples: &[f32]) {
        let _ = self.tx.send(Msg::Sys(samples.to_vec()));
    }

    /// Writes the rest of the mic, after every push made before this call.
    /// Returns the canceller's report as JSON; later pushes are dropped.
    pub fn finish(&self) -> String {
        let (reply, answer) = mpsc::channel();
        if self.tx.send(Msg::Finish(reply)).is_err() {
            return "{}".into();
        }
        answer.recv().unwrap_or_else(|_| "{}".into())
    }

    /// Closes the chunk writer, finishing first if `finish` wasn't called.
    pub fn close(&self) {
        let (reply, answer) = mpsc::channel();
        if self.tx.send(Msg::Close(reply)).is_ok() {
            let _ = answer.recv();
        }
    }
}

fn work(rx: Receiver<Msg>, mut out: impl Blocks) {
    let mut live = Live::new(TARGET_RATE);
    // Both streams are placed on one clock from the same frame 0 (`Timeline`),
    // so the lag is the echo path alone and 0 ms is its lower bound.
    live.seed(0.0);
    let mut cleaned = Cleaned::default();
    let mut finished = false;
    for msg in rx {
        match msg {
            Msg::Mic(s) => live.push_mic(&s),
            Msg::Sys(s) => live.push_sys(&s),
            Msg::Finish(reply) => {
                if !finished {
                    finished = true;
                    live.finish();
                    cleaned.take(&mut live, &mut out, true);
                }
                let _ = reply.send(live.report());
                continue;
            }
            Msg::Close(reply) => {
                if !finished {
                    live.finish();
                    cleaned.take(&mut live, &mut out, true);
                }
                out.close();
                let _ = reply.send(());
                return;
            }
        }
        cleaned.take(&mut live, &mut out, false);
    }
    out.close();
}

/// The cleaned mic on its way to the chunk writer, in whole VAD blocks so its
/// silence detection judges the same blocks it did on the raw mic.
#[derive(Default)]
struct Cleaned {
    pending: Vec<f32>,
    pulled: Vec<f32>,
}

impl Cleaned {
    fn take(&mut self, live: &mut Live, out: &mut impl Blocks, last: bool) {
        self.pulled.resize(VAD_BLOCK, 0.0);
        loop {
            let n = live.pull(&mut self.pulled);
            self.pending.extend_from_slice(&self.pulled[..n]);
            if n < self.pulled.len() {
                break;
            }
        }
        let whole = self.pending.len() / VAD_BLOCK * VAD_BLOCK;
        for b in self.pending[..whole].chunks(VAD_BLOCK) {
            out.write(b);
        }
        self.pending.drain(..whole);
        if last && !self.pending.is_empty() {
            out.write(&self.pending);
            self.pending.clear();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use echo_probe::synth::{scenario, ScenarioConfig};
    use std::sync::Mutex;

    #[derive(Default)]
    struct Written {
        samples: Vec<f32>,
        writes: Vec<usize>,
        closed: bool,
    }

    #[derive(Clone, Default)]
    struct Collect(Arc<Mutex<Written>>);

    impl Blocks for Collect {
        fn write(&mut self, block: &[f32]) {
            let mut g = self.0.lock().unwrap();
            g.samples.extend_from_slice(block);
            g.writes.push(block.len());
        }
        fn close(&mut self) {
            self.0.lock().unwrap().closed = true;
        }
    }

    fn energy(v: &[f32]) -> f64 {
        v.iter().map(|&x| (x as f64) * (x as f64)).sum()
    }

    /// Both streams in VAD blocks, the system stream two blocks behind.
    fn feed(echo: &LiveEcho, mic: &[f32], sys: &[f32]) {
        let late = 2 * VAD_BLOCK;
        let mut at = 0;
        while at < mic.len() {
            let next = (at + VAD_BLOCK).min(mic.len());
            echo.push_mic(&mic[at..next]);
            let (from, to) = (at.saturating_sub(late), next.saturating_sub(late));
            if to > from {
                echo.push_sys(&sys[from..to]);
            }
            at = next;
        }
        let from = mic.len().saturating_sub(late);
        echo.push_sys(&sys[from..]);
    }

    #[test]
    fn every_mic_sample_comes_out_once_in_vad_blocks_without_the_echo() {
        let s = scenario(&ScenarioConfig { dur_s: 30.0, lag_ms: 60.0, near_db: -60.0, ..Default::default() });
        let out = Collect::default();
        let echo = LiveEcho::start(out.clone()).unwrap();
        feed(&echo, &s.mic, &s.sys);
        let report: serde_json::Value = serde_json::from_str(&echo.finish()).unwrap();
        echo.close();

        let g = out.0.lock().unwrap();
        assert!(g.closed);
        assert_eq!(g.samples.len(), s.mic.len());
        let (last, whole) = g.writes.split_last().unwrap();
        assert!(whole.iter().all(|&n| n == VAD_BLOCK), "{:?}", g.writes);
        assert!(*last <= VAD_BLOCK);
        let tail = s.mic.len() / 2;
        let removed = 10.0 * (energy(&s.mic[tail..]) / energy(&g.samples[tail..])).log10();
        assert!(removed > 20.0, "{removed:.1} dB");
        assert!(report["changes"].as_array().is_some_and(|c| !c.is_empty()), "{report}");
    }

    #[test]
    fn the_users_own_voice_comes_through() {
        // No system audio at all: nothing to cancel.
        let s = scenario(&ScenarioConfig { dur_s: 12.0, ..Default::default() });
        let out = Collect::default();
        let echo = LiveEcho::start(out.clone()).unwrap();
        feed(&echo, &s.near, &vec![0.0; s.near.len()]);
        echo.finish();
        echo.close();
        let g = out.0.lock().unwrap();
        assert_eq!(g.samples.len(), s.near.len());
        let change = 10.0 * (energy(&g.samples) / energy(&s.near)).log10();
        assert!(change.abs() < 1.0, "{change:.2} dB");
    }

    #[test]
    fn pushes_after_finish_are_dropped_and_close_finishes_first() {
        let out = Collect::default();
        let echo = LiveEcho::start(out.clone()).unwrap();
        echo.push_mic(&[0.1; 3_000]);
        echo.close();
        echo.push_mic(&[0.2; 1_000]);
        assert_eq!(echo.finish(), "{}");
        let g = out.0.lock().unwrap();
        assert_eq!(g.samples.len(), 3_000);
        assert!(g.closed);
    }
}

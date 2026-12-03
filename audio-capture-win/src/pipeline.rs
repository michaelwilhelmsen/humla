//! One source's path from device-rate mono samples to its chunk and full
//! WAVs: resample to 16 kHz, cut into fixed VAD blocks, write both files,
//! and account for it in the heartbeat and timing report.

use crate::chunker::{lock, ChunkWriter, FullRecordingWriter, SharedStats};
use crate::echo::LiveEcho;
use crate::events::EventSink;
use crate::resample::Resampler;
use crate::timing::StreamTiming;
use crate::wav::TARGET_RATE;
use std::path::Path;
use std::sync::Arc;

/// 64 ms at 16 kHz: what the VAD judges at a time, near the Swift mic tap's
/// 4096-frame buffers.
pub const VAD_BLOCK: usize = 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source {
    Mic,
    Sys,
}

impl Source {
    pub fn name(self) -> &'static str {
        match self {
            Source::Mic => "mic",
            Source::Sys => "sys",
        }
    }
}

enum Chunks {
    Own(Box<ChunkWriter>),
    /// The mic with live echo cancellation: its chunk writer sits behind the canceller.
    Cleaned(Arc<LiveEcho>),
}

pub struct StreamPipeline {
    source: Source,
    resampler: Option<Resampler>,
    pending: Vec<f32>,
    chunks: Chunks,
    /// The system stream, as the canceller's reference.
    feeds: Option<Arc<LiveEcho>>,
    full: FullRecordingWriter,
    pub timing: Arc<StreamTiming>,
    stats: SharedStats,
}

impl StreamPipeline {
    pub fn new(source: Source, dir: &Path, sink: Arc<dyn EventSink>, stats: SharedStats) -> Self {
        let chunks = Chunks::Own(Box::new(ChunkWriter::new(source.name(), dir, sink.clone(), stats.clone())));
        Self::with_chunks(source, dir, sink, stats, chunks, None)
    }

    /// The mic's chunks come out of `echo`, which holds the mic's chunk
    /// writer; the system stream feeds it as well as writing its own.
    pub fn with_echo(
        source: Source,
        dir: &Path,
        sink: Arc<dyn EventSink>,
        stats: SharedStats,
        echo: Arc<LiveEcho>,
    ) -> Self {
        match source {
            Source::Mic => Self::with_chunks(source, dir, sink, stats, Chunks::Cleaned(echo), None),
            Source::Sys => {
                let chunks = Chunks::Own(Box::new(ChunkWriter::new(source.name(), dir, sink.clone(), stats.clone())));
                Self::with_chunks(source, dir, sink, stats, chunks, Some(echo))
            }
        }
    }

    fn with_chunks(
        source: Source,
        dir: &Path,
        sink: Arc<dyn EventSink>,
        stats: SharedStats,
        chunks: Chunks,
        feeds: Option<Arc<LiveEcho>>,
    ) -> Self {
        Self {
            source,
            resampler: None,
            pending: Vec::with_capacity(VAD_BLOCK * 2),
            chunks,
            feeds,
            full: FullRecordingWriter::new(source.name(), dir, sink),
            timing: Arc::new(StreamTiming::new()),
            stats,
        }
    }

    /// Switch to input at `rate`, first emitting what the old rate still held.
    pub fn set_input_rate(&mut self, rate: u32) {
        if self.resampler.as_ref().map(|r| r.in_rate()) == Some(rate) {
            return;
        }
        if let Some(mut r) = self.resampler.take() {
            let tail = r.flush();
            self.timing.add_out_frames(tail.len() as u64);
            self.write_out(&tail);
        }
        self.resampler = Some(Resampler::new(rate, TARGET_RATE));
    }

    /// Captured audio at the current input rate. `stamp` and `arrival` are
    /// clock seconds for the timing report; `silence` marks frames the
    /// stream never delivered, kept out of the heartbeat's counts.
    pub fn push(&mut self, samples: &[f32], stamp: Option<f64>, arrival: f64, silence: bool) {
        let Some(r) = self.resampler.as_mut() else { return };
        let in_rate = r.in_rate() as f64;
        let out = r.process(samples);
        if !silence {
            let peak = crate::chunker::peak(&out);
            let mut s = lock(&self.stats);
            match self.source {
                Source::Mic => {
                    s.mic_frames += out.len() as u64;
                    s.mic_peak = s.mic_peak.max(peak);
                }
                Source::Sys => {
                    s.sys_frames += out.len() as u64;
                    s.sys_peak = s.sys_peak.max(peak);
                }
            }
        }
        self.timing.note(stamp, arrival, samples.len() as u64, in_rate, out.len() as u64);
        self.write_out(&out);
    }

    fn write_out(&mut self, out: &[f32]) {
        self.pending.extend_from_slice(out);
        let whole = self.pending.len() / VAD_BLOCK * VAD_BLOCK;
        if whole == 0 {
            return;
        }
        let blocks: Vec<f32> = self.pending.drain(..whole).collect();
        for b in blocks.chunks(VAD_BLOCK) {
            self.write_chunks(b);
            self.full.write(b);
        }
    }

    fn write_chunks(&mut self, b: &[f32]) {
        match &mut self.chunks {
            Chunks::Own(w) => w.write(b),
            Chunks::Cleaned(echo) => echo.push_mic(b),
        }
        if let Some(echo) = &self.feeds {
            echo.push_sys(b);
        }
    }

    /// Emit everything still buffered: the resampler's lookahead and the
    /// last partial VAD block.
    pub fn flush(&mut self) {
        if let Some(r) = self.resampler.as_mut() {
            let tail = r.flush();
            self.timing.add_out_frames(tail.len() as u64);
            self.write_out(&tail);
        }
        if !self.pending.is_empty() {
            let rest = std::mem::take(&mut self.pending);
            self.write_chunks(&rest);
            self.full.write(&rest);
        }
    }

    pub fn close_full(&mut self) {
        self.full.close();
    }

    pub fn close_chunks(&mut self) {
        match &mut self.chunks {
            Chunks::Own(w) => w.close(),
            Chunks::Cleaned(echo) => echo.close(),
        }
    }

    pub fn late_writes(&self) -> u64 {
        self.full.late_write_count()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::VecSink;
    use crate::testutil::tempdir;

    #[test]
    fn resampled_frames_reach_both_files_and_the_counters() {
        let dir = tempdir("pipeline");
        let sink = Arc::new(VecSink::new());
        let stats: SharedStats = Arc::default();
        let mut p = StreamPipeline::new(Source::Sys, &dir, sink.clone(), stats.clone());
        p.set_input_rate(48_000);
        let tone: Vec<f32> = (0..48_000).map(|k| (k as f32 * 0.05).sin() * 0.3).collect();
        for c in tone.chunks(480) {
            p.push(c, Some(0.0), 0.0, false);
        }
        p.push(&vec![0.0; 48_000], None, 0.0, true);
        p.flush();
        p.close_full();
        p.close_chunks();
        let ev = sink.take();
        let full = ev.iter().find(|e| e["event"] == "full_recording").unwrap();
        assert_eq!(full["duration_ms"], 2000);
        assert_eq!(full["source"], "sys");
        let s = lock(&stats);
        assert!(s.sys_frames >= 15_900 && s.sys_frames <= 16_000, "{}", s.sys_frames);
        assert_eq!(s.mic_frames, 0);
        assert!(s.sys_peak > 0.29);
        let report = p.timing.report("sys", 0.0);
        assert_eq!(report["frames_written"], 32_000);
    }
}

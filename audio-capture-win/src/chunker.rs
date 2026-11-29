//! Per-source writers, ported from `ChunkWriter` / `FullRecordingWriter` in
//! the Swift sidecar's main.swift: the VAD-bounded chunk WAVs and the
//! whole-take WAV, with the same thresholds, file names and events.

use crate::events::{self, EventSink};
use crate::wav::{WavWriter, TARGET_RATE};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

/// A chunk whose loudest sample stays below this is deleted, not emitted.
pub const SILENCE_THRESHOLD: f32 = 0.005;
/// A buffer whose peak reaches this counts as voice for the VAD.
pub const VAD_FRAME_THRESHOLD: f32 = 0.008;
pub const MIN_SECONDS: f64 = 1.0;
pub const MAX_SECONDS: f64 = 15.0;
pub const VAD_SILENCE_MS: f64 = 500.0;

/// Counters the heartbeat reports, shared by both sources.
#[derive(Default)]
pub struct Stats {
    pub mic_frames: u64,
    pub sys_frames: u64,
    pub chunks: u64,
    pub mic_peak: f32,
    pub sys_peak: f32,
}

pub type SharedStats = Arc<Mutex<Stats>>;

pub fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

pub struct ChunkWriter {
    source: &'static str,
    dir: PathBuf,
    min_frames: u64,
    max_frames: u64,
    vad_silence_frames: u64,
    index: u32,
    file: Option<WavWriter>,
    written: u64,
    chunk_peak: f32,
    silent_run: u64,
    total_frames: u64,
    chunk_start_frames: u64,
    closed: bool,
    sink: Arc<dyn EventSink>,
    stats: SharedStats,
}

impl ChunkWriter {
    pub fn new(source: &'static str, dir: &Path, sink: Arc<dyn EventSink>, stats: SharedStats) -> Self {
        let rate = TARGET_RATE as f64;
        Self {
            source,
            dir: dir.to_path_buf(),
            min_frames: (MIN_SECONDS * rate) as u64,
            max_frames: (MAX_SECONDS * rate) as u64,
            vad_silence_frames: (VAD_SILENCE_MS / 1000.0 * rate) as u64,
            index: 0,
            file: None,
            written: 0,
            chunk_peak: 0.0,
            silent_run: 0,
            total_frames: 0,
            chunk_start_frames: 0,
            closed: false,
            sink,
            stats,
        }
    }

    /// One buffer of 16 kHz mono audio. The VAD judges each call as a whole,
    /// as the Swift writer judges each tap buffer.
    pub fn write(&mut self, buffer: &[f32]) {
        if self.closed || buffer.is_empty() {
            return;
        }
        if let Err(e) = self.write_inner(buffer) {
            self.sink.emit(events::error(&format!("{} write: {e}", self.source)));
        }
    }

    fn write_inner(&mut self, buffer: &[f32]) -> std::io::Result<()> {
        if self.file.is_none() {
            self.open_next()?;
        }
        self.file.as_mut().expect("opened").write(buffer)?;
        let n = buffer.len() as u64;
        self.written += n;
        self.total_frames += n;
        let peak = peak(buffer);
        if peak > self.chunk_peak {
            self.chunk_peak = peak;
        }
        if peak < VAD_FRAME_THRESHOLD {
            self.silent_run += n;
        } else {
            self.silent_run = 0;
        }
        let vad_rotate = self.written >= self.min_frames && self.silent_run >= self.vad_silence_frames;
        if self.written >= self.max_frames || vad_rotate {
            self.finish_chunk()?;
        }
        Ok(())
    }

    fn open_next(&mut self) -> std::io::Result<()> {
        self.index += 1;
        let path = self.dir.join(format!("{}-chunk-{:04}.wav", self.source, self.index));
        self.file = Some(WavWriter::create(&path, TARGET_RATE, 1)?);
        self.written = 0;
        self.chunk_start_frames = self.total_frames;
        Ok(())
    }

    /// Close the open chunk: emitted if it held anything audible, deleted if not.
    fn finish_chunk(&mut self) -> std::io::Result<()> {
        let Some(file) = self.file.take() else { return Ok(()) };
        let path = file.path().to_path_buf();
        let written = self.written;
        let audible = self.chunk_peak >= SILENCE_THRESHOLD;
        self.chunk_peak = 0.0;
        self.silent_run = 0;
        self.written = 0;
        file.finish()?;
        if written > 0 && audible {
            let start_ms = (self.chunk_start_frames as f64 / TARGET_RATE as f64 * 1000.0) as u64;
            self.sink.emit(events::chunk(self.source, &path.to_string_lossy(), start_ms));
            lock(&self.stats).chunks += 1;
        } else {
            let _ = std::fs::remove_file(&path);
        }
        Ok(())
    }

    pub fn close(&mut self) {
        if self.closed {
            return;
        }
        self.closed = true;
        if let Err(e) = self.finish_chunk() {
            self.sink.emit(events::error(&format!("{} write: {e}", self.source)));
        }
    }
}

pub struct FullRecordingWriter {
    source: &'static str,
    dir: PathBuf,
    file: Option<WavWriter>,
    written: u64,
    closed: bool,
    writes_after_close: u64,
    sink: Arc<dyn EventSink>,
}

impl FullRecordingWriter {
    pub fn new(source: &'static str, dir: &Path, sink: Arc<dyn EventSink>) -> Self {
        Self { source, dir: dir.to_path_buf(), file: None, written: 0, closed: false, writes_after_close: 0, sink }
    }

    /// Whether the buffer reached the file: false once closed, or on a failed write.
    pub fn write(&mut self, buffer: &[f32]) -> bool {
        if self.closed {
            self.writes_after_close += 1;
            if self.writes_after_close == 1 {
                events::log(&format!(
                    "capture timing: a {} buffer reached the full-recording writer after it closed; dropped, with any after it",
                    self.source
                ));
            }
            return false;
        }
        if buffer.is_empty() {
            return true;
        }
        let result = (|| {
            if self.file.is_none() {
                let path = self.dir.join(format!("{}-full.wav", self.source));
                self.file = Some(WavWriter::create(&path, TARGET_RATE, 1)?);
            }
            self.file.as_mut().expect("opened").write(buffer)
        })();
        match result {
            Ok(()) => {
                self.written += buffer.len() as u64;
                true
            }
            Err(e) => {
                self.sink.emit(events::error(&format!("{} full write: {e}", self.source)));
                false
            }
        }
    }

    pub fn late_write_count(&self) -> u64 {
        self.writes_after_close
    }

    pub fn close(&mut self) {
        if self.closed {
            return;
        }
        self.closed = true;
        let Some(file) = self.file.take() else { return };
        let path = file.path().to_path_buf();
        if let Err(e) = file.finish() {
            self.sink.emit(events::error(&format!("{} full write: {e}", self.source)));
        }
        if self.written > 0 {
            let duration_ms = (self.written as f64 / TARGET_RATE as f64 * 1000.0) as u64;
            self.sink.emit(events::full_recording(self.source, &path.to_string_lossy(), duration_ms));
        }
        self.written = 0;
    }
}

pub fn peak(buffer: &[f32]) -> f32 {
    buffer.iter().fold(0.0f32, |p, s| if s.abs() > p { s.abs() } else { p })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::VecSink;
    use crate::testutil::{tempdir, tone};
    use serde_json::Value;

    const BLOCK: usize = 1024;

    fn feed(w: &mut ChunkWriter, samples: &[f32]) {
        for b in samples.chunks(BLOCK) {
            w.write(b);
        }
    }

    fn chunks(events: &[Value]) -> Vec<(String, u64)> {
        events
            .iter()
            .filter(|e| e["event"] == "chunk")
            .map(|e| (e["path"].as_str().unwrap().to_string(), e["start_ms"].as_u64().unwrap()))
            .collect()
    }

    fn writer(tag: &str) -> (PathBuf, Arc<VecSink>, SharedStats, ChunkWriter) {
        let dir = tempdir(tag);
        let sink = Arc::new(VecSink::new());
        let stats: SharedStats = Arc::default();
        let w = ChunkWriter::new("mic", &dir, sink.clone(), stats.clone());
        (dir, sink, stats, w)
    }

    #[test]
    fn swift_thresholds_in_frames() {
        let (_d, _s, _st, w) = writer("thresholds");
        assert_eq!(w.min_frames, 16_000);
        assert_eq!(w.max_frames, 240_000);
        assert_eq!(w.vad_silence_frames, 8_000);
    }

    #[test]
    fn a_pause_after_speech_closes_the_chunk() {
        let (dir, sink, stats, mut w) = writer("vad");
        // 3 s of speech, 1 s of silence, 2 s of speech.
        let mut audio = tone(0.5, 3 * 16_000);
        audio.extend(vec![0.0; 16_000]);
        audio.extend(tone(0.5, 2 * 16_000));
        feed(&mut w, &audio);
        w.close();
        let c = chunks(&sink.take());
        assert_eq!(c.len(), 2, "{c:?}");
        // Speech ends inside block 46 (47 * 1024 > 48000); the silent run then
        // needs 8 whole silent blocks to reach 8000 frames.
        let first_len = (47 + 8) * BLOCK as u64;
        assert_eq!(c[0].1, 0);
        assert_eq!(c[1].1, first_len * 1000 / 16_000);
        assert!(c[0].0.ends_with("mic-chunk-0001.wav"));
        assert!(c[1].0.ends_with("mic-chunk-0002.wav"));
        let (rate, s) = crate::wav::read_i16_mono(&dir.join("mic-chunk-0001.wav"));
        assert_eq!(rate, 16_000);
        assert_eq!(s.len() as u64, first_len);
        assert_eq!(lock(&stats).chunks, 2);
    }

    #[test]
    fn no_vad_split_before_the_minimum() {
        let (_dir, sink, _st, mut w) = writer("min");
        // 0.5 s of speech then 0.8 s of silence: the silence is long enough,
        // but the chunk only reaches 1.0 s part-way through it.
        let mut audio = tone(0.5, 8_000);
        audio.extend(vec![0.0; 12_800]);
        audio.extend(tone(0.5, 16_000));
        feed(&mut w, &audio);
        w.close();
        let c = chunks(&sink.take());
        assert_eq!(c.len(), 2);
        // Rotates on the first block at or past 16000 frames with >= 8000 silent.
        let blocks = 16_000usize.div_ceil(BLOCK) as u64;
        assert_eq!(c[1].1, blocks * BLOCK as u64 * 1000 / 16_000);
    }

    #[test]
    fn continuous_speech_is_capped_at_fifteen_seconds() {
        let (_dir, sink, _st, mut w) = writer("max");
        feed(&mut w, &tone(0.5, 40 * 16_000));
        w.close();
        let c = chunks(&sink.take());
        assert_eq!(c.len(), 3);
        let cap = 240_000usize.div_ceil(BLOCK) as u64 * BLOCK as u64;
        assert_eq!(c[1].1, cap * 1000 / 16_000);
        assert_eq!(c[2].1, 2 * cap * 1000 / 16_000);
    }

    #[test]
    fn quiet_chunks_are_deleted_not_emitted() {
        let (dir, sink, stats, mut w) = writer("quiet");
        // Peak 0.004: under the chunk threshold.
        feed(&mut w, &tone(0.004, 20 * 16_000));
        w.close();
        assert!(chunks(&sink.take()).is_empty());
        assert_eq!(lock(&stats).chunks, 0);
        let left: Vec<_> = std::fs::read_dir(&dir).unwrap().collect();
        assert!(left.is_empty(), "{left:?}");
    }

    #[test]
    fn audio_between_vad_and_chunk_thresholds_is_kept_but_reads_as_silence() {
        let (_dir, sink, _st, mut w) = writer("between");
        // Peak 0.006: loud enough to keep, too quiet to count as voice, so the
        // VAD rotates at the first block past one second.
        feed(&mut w, &tone(0.006, 3 * 16_000));
        w.close();
        let c = chunks(&sink.take());
        let blocks = 16_000usize.div_ceil(BLOCK) as u64;
        assert_eq!(c[1].1, blocks * BLOCK as u64 * 1000 / 16_000);
    }

    #[test]
    fn nothing_after_close() {
        let (_dir, sink, _st, mut w) = writer("closed");
        feed(&mut w, &tone(0.5, 16_000));
        w.close();
        feed(&mut w, &tone(0.5, 16_000));
        w.close();
        assert_eq!(chunks(&sink.take()).len(), 1);
    }

    #[test]
    fn full_recording_reports_its_length_and_drops_late_writes() {
        let dir = tempdir("full");
        let sink = Arc::new(VecSink::new());
        let mut f = FullRecordingWriter::new("sys", &dir, sink.clone());
        assert!(f.write(&vec![0.1; 24_000]));
        f.close();
        assert!(!f.write(&[0.1; 10]));
        assert_eq!(f.late_write_count(), 1);
        let ev = sink.take();
        assert_eq!(ev.len(), 1);
        assert_eq!(ev[0]["event"], "full_recording");
        assert_eq!(ev[0]["source"], "sys");
        assert_eq!(ev[0]["duration_ms"], 1500);
        assert!(ev[0]["path"].as_str().unwrap().ends_with("sys-full.wav"));
        let (_, s) = crate::wav::read_i16_mono(&dir.join("sys-full.wav"));
        assert_eq!(s.len(), 24_000);
    }

    #[test]
    fn an_empty_full_recording_says_nothing() {
        let dir = tempdir("full-empty");
        let sink = Arc::new(VecSink::new());
        let mut f = FullRecordingWriter::new("mic", &dir, sink.clone());
        f.close();
        assert!(sink.take().is_empty());
        assert!(!dir.join("mic-full.wav").exists());
    }
}

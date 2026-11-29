//! `--import <file>`: decode a file (or a retained take's WAV, for a replay),
//! run it through the mic writers at full speed, and report the same
//! `chunk` / `full_recording` / `stopped` events as a live capture.

use crate::chunker::SharedStats;
use crate::events::{self, EventSink};
use crate::pipeline::{Source, StreamPipeline};
use std::path::Path;
use std::sync::Arc;
use symphonia::core::audio::Channels;
use symphonia::core::codecs::audio::AudioDecoderOptions;
use symphonia::core::errors::Error;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, TrackType};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;

/// Returns the process exit code.
pub fn run(file: &Path, out: &Path, sink: Arc<dyn EventSink>) -> i32 {
    let _ = std::fs::create_dir_all(out);
    let stats: SharedStats = Arc::default();
    let mut mic = StreamPipeline::new(Source::Mic, out, sink.clone(), stats);
    let name = file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let result = decode(file, |rate, mono| {
        mic.set_input_rate(rate);
        mic.push(mono, None, 0.0, false);
    });
    let code = match result {
        Ok(()) => 0,
        Err(DecodeFailure::Open(msg)) => {
            sink.emit(events::error(&format!("import open {name}: {msg}")));
            sink.emit(events::simple("stopped"));
            return 1;
        }
        Err(DecodeFailure::Read(msg)) => {
            sink.emit(events::error(&format!("import read: {msg}")));
            0
        }
    };
    mic.flush();
    mic.close_chunks();
    mic.close_full();
    sink.emit(events::simple("stopped"));
    code
}

#[derive(Debug)]
pub enum DecodeFailure {
    /// Nothing decodable: the file, its format or its codec.
    Open(String),
    /// Decoding stopped part-way; what came before was delivered.
    Read(String),
}

/// Decode `file` and hand each packet over as mono samples at its rate.
pub fn decode(file: &Path, mut each: impl FnMut(u32, &[f32])) -> Result<(), DecodeFailure> {
    let open = |e: &dyn std::fmt::Display| DecodeFailure::Open(e.to_string());
    let src = std::fs::File::open(file).map_err(|e| open(&e))?;
    let mss = MediaSourceStream::new(Box::new(src), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = file.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let mut format = symphonia::default::get_probe()
        .probe(&hint, mss, FormatOptions::default(), MetadataOptions::default())
        .map_err(|e| open(&e))?;
    let track = format.default_track(TrackType::Audio).ok_or_else(|| DecodeFailure::Open("no audio track".into()))?;
    let track_id = track.id;
    let params = track
        .codec_params
        .as_ref()
        .and_then(|p| p.audio())
        .ok_or_else(|| DecodeFailure::Open("no audio codec parameters".into()))?;
    let mut decoder = symphonia::default::get_codecs()
        .make_audio_decoder(params, &AudioDecoderOptions::default())
        .map_err(|e| open(&e))?;

    let mut interleaved: Vec<f32> = Vec::new();
    let mut mono: Vec<f32> = Vec::new();
    let mut decoded_any = false;
    loop {
        let packet = match format.next_packet() {
            Ok(Some(p)) => p,
            Ok(None) => break,
            // A chained stream changing its track list, or a read that fails at
            // the tail: either way, what was decoded stands.
            Err(Error::ResetRequired) => break,
            Err(Error::IoError(e)) if decoded_any && e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(if decoded_any { DecodeFailure::Read(e.to_string()) } else { open(&e) }),
        };
        if packet.track_id != track_id {
            continue;
        }
        let buf = match decoder.decode(&packet) {
            Ok(b) => b,
            Err(Error::DecodeError(_)) | Err(Error::IoError(_)) => continue,
            Err(e) => return Err(if decoded_any { DecodeFailure::Read(e.to_string()) } else { open(&e) }),
        };
        let spec = buf.spec();
        let rate = spec.rate();
        let channels = spec.channels().count().max(1);
        let pick = mono_source(spec.channels());
        interleaved.resize(buf.samples_interleaved(), 0.0);
        buf.copy_to_slice_interleaved(&mut interleaved[..]);
        mono.clear();
        mono.extend(interleaved.chunks_exact(channels).map(|f| match pick {
            Some(c) => f[c],
            None if channels == 1 => f[0],
            None => (f[0] + f[1]) * 0.5,
        }));
        if !mono.is_empty() {
            decoded_any = true;
            each(rate, &mono);
        }
    }
    if decoded_any {
        Ok(())
    } else {
        Err(DecodeFailure::Open("no audio decoded".into()))
    }
}

/// The one channel to keep, or `None` to average the first two. Surround keeps
/// its centre, where the dialogue is; unlabelled multichannel keeps input 1.
fn mono_source(channels: &Channels) -> Option<usize> {
    match channels {
        Channels::Positioned(pos) if channels.count() > 2 => {
            let bits = pos.bits();
            let centre = symphonia::core::audio::Position::FRONT_CENTER.bits();
            if bits & centre != 0 {
                Some((bits & (centre - 1)).count_ones() as usize)
            } else {
                None
            }
        }
        Channels::Positioned(_) => None,
        _ if channels.count() > 2 => Some(0),
        _ if channels.count() == 2 => None,
        _ => Some(0),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::VecSink;
    use crate::testutil::{tempdir, write_test_wav};

    #[test]
    fn imports_a_stereo_44k_wav_through_the_mic_writers() {
        let dir = tempdir("import");
        let src = dir.join("in.wav");
        // 3 s of a loud left/right tone, 1 s of silence, 2 s of tone.
        let rate = 44_100;
        let mut frames: Vec<[f32; 2]> = Vec::new();
        for k in 0..rate * 6 {
            let t = k as f32 / rate as f32;
            let loud = !(3.0..4.0).contains(&t);
            let v = if loud { (t * 2.0 * std::f32::consts::PI * 440.0).sin() * 0.4 } else { 0.0 };
            frames.push([v, v]);
        }
        write_test_wav(&src, rate as u32, &frames);
        let out = dir.join("out");
        let sink = Arc::new(VecSink::new());
        assert_eq!(run(&src, &out, sink.clone()), 0);
        let ev = sink.take();
        let kinds: Vec<&str> = ev.iter().map(|e| e["event"].as_str().unwrap()).collect();
        assert_eq!(kinds, ["chunk", "chunk", "full_recording", "stopped"]);
        assert!(ev.iter().all(|e| e["source"].is_null() || e["source"] == "mic"));
        assert_eq!(ev[2]["duration_ms"], 6000);
        let (r, s) = crate::wav::read_i16_mono(&out.join("mic-full.wav"));
        assert_eq!(r, 16_000);
        assert_eq!(s.len(), 96_000);
        assert!(ev[1]["start_ms"].as_u64().unwrap() > 3000);
    }

    #[test]
    fn replays_a_16k_mono_take_unchanged() {
        let dir = tempdir("replay");
        let src = dir.join("mic.wav");
        let frames: Vec<[f32; 1]> = (0..32_000).map(|k| [((k as f32) * 0.07).sin() * 0.5]).collect();
        write_test_wav(&src, 16_000, &frames);
        let out = dir.join("out");
        let sink = Arc::new(VecSink::new());
        assert_eq!(run(&src, &out, sink.clone()), 0);
        let (_, original) = crate::wav::read_i16_mono(&src);
        let (_, copy) = crate::wav::read_i16_mono(&out.join("mic-full.wav"));
        assert_eq!(original, copy);
    }

    #[test]
    fn an_unreadable_file_errors_then_stops() {
        let dir = tempdir("import-bad");
        let src = dir.join("bad.m4a");
        std::fs::write(&src, b"not audio at all").unwrap();
        let sink = Arc::new(VecSink::new());
        assert_eq!(run(&src, &dir.join("out"), sink.clone()), 1);
        let ev = sink.take();
        assert_eq!(ev.len(), 2);
        assert_eq!(ev[0]["event"], "error");
        assert!(ev[0]["message"].as_str().unwrap().starts_with("import open bad.m4a: "));
        assert_eq!(ev[1]["event"], "stopped");
    }
}

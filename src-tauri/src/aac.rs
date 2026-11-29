//! Decoding the AAC playback a Mac recorded (`playback.m4a`), where macOS's
//! `afconvert` isn't available. Only 16 kHz mono counts, the format Humla writes.

use std::path::Path;
use symphonia::core::codecs::audio::AudioDecoderOptions;
use symphonia::core::errors::Error;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, TrackType};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;

pub fn decode_16k_mono(path: &Path) -> anyhow::Result<Vec<i16>> {
    let bytes = std::fs::read(path)?;
    let window = edit_window(&bytes);
    let mss = MediaSourceStream::new(Box::new(std::io::Cursor::new(bytes)), Default::default());
    let mut hint = Hint::new();
    hint.with_extension("m4a");
    let mut format = symphonia::default::get_probe().probe(
        &hint,
        mss,
        FormatOptions::default(),
        MetadataOptions::default(),
    )?;
    let track = format
        .default_track(TrackType::Audio)
        .ok_or_else(|| anyhow::anyhow!("no audio track"))?;
    let track_id = track.id;
    let params = track
        .codec_params
        .as_ref()
        .and_then(|p| p.audio())
        .ok_or_else(|| anyhow::anyhow!("no audio codec parameters"))?;
    let mut decoder =
        symphonia::default::get_codecs().make_audio_decoder(params, &AudioDecoderOptions::default())?;

    let mut out: Vec<i16> = Vec::new();
    let mut frame: Vec<f32> = Vec::new();
    loop {
        let packet = match format.next_packet() {
            Ok(Some(p)) => p,
            Ok(None) | Err(Error::ResetRequired) => break,
            Err(Error::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(e.into()),
        };
        if packet.track_id != track_id {
            continue;
        }
        let buf = match decoder.decode(&packet) {
            Ok(b) => b,
            Err(Error::DecodeError(_)) => continue,
            Err(e) => return Err(e.into()),
        };
        let spec = buf.spec();
        if spec.rate() != 16_000 || spec.channels().count() != 1 {
            anyhow::bail!("not 16 kHz mono: {} Hz, {} channels", spec.rate(), spec.channels().count());
        }
        frame.resize(buf.samples_interleaved(), 0.0);
        buf.copy_to_slice_interleaved(&mut frame[..]);
        out.extend(frame.iter().map(|s| (s.clamp(-1.0, 1.0) * 32767.0) as i16));
    }
    if let Some((skip, keep)) = window {
        out.drain(..(skip as usize).min(out.len()));
        if let Some(keep) = keep {
            out.truncate(keep as usize);
        }
    }
    if out.is_empty() {
        anyhow::bail!("no audio decoded");
    }
    Ok(out)
}

/// The encoder's priming and padding: the samples to skip at the start and,
/// when the file says, how many to keep after them. Apple's encoder writes them
/// as iTunes gapless info, other encoders as an edit list.
fn edit_window(bytes: &[u8]) -> Option<(u64, Option<u64>)> {
    itunes_gapless(bytes).or_else(|| edit_list(bytes))
}

/// `iTunSMPB`: hex fields, the second the priming and the fourth the length.
fn itunes_gapless(bytes: &[u8]) -> Option<(u64, Option<u64>)> {
    let at = bytes.windows(8).position(|w| w == b"iTunSMPB")?;
    let rest = &bytes[at..];
    let data = rest.windows(4).position(|w| w == b"data")?;
    let size = u32_at(rest, data.checked_sub(4)?)? as usize;
    let text = rest.get(data + 12..data - 4 + size)?;
    let fields: Vec<u64> = std::str::from_utf8(text)
        .ok()?
        .split_whitespace()
        .map(|f| u64::from_str_radix(f, 16))
        .collect::<Result<_, _>>()
        .ok()?;
    Some((*fields.get(1)?, fields.get(3).copied().filter(|n| *n > 0)))
}

fn edit_list(bytes: &[u8]) -> Option<(u64, Option<u64>)> {
    let movie_scale = full_box_field(bytes, b"mvhd", 12)?;
    let media_scale = full_box_field(bytes, b"mdhd", 12)?;
    let elst = find_box(bytes, b"elst")?;
    let version = *elst.first()?;
    if u32_at(elst, 4)? == 0 {
        return None;
    }
    let (duration, media_time) = if version == 1 {
        (u64_at(elst, 8)?, u64_at(elst, 16)? as i64)
    } else {
        (u32_at(elst, 8)? as u64, u32_at(elst, 12)? as i32 as i64)
    };
    let skip = media_time.max(0) as u64;
    let keep = (movie_scale > 0 && duration > 0).then(|| duration * media_scale as u64 / movie_scale as u64);
    Some((skip, keep))
}

/// A 32-bit field `offset` bytes into a version-0 full box's payload.
fn full_box_field(bytes: &[u8], kind: &[u8; 4], offset: usize) -> Option<u32> {
    let payload = find_box(bytes, kind)?;
    if *payload.first()? != 0 {
        // Version 1 widens the times before the timescale by eight bytes.
        return u32_at(payload, offset + 8);
    }
    u32_at(payload, offset)
}

/// The payload of the first box of `kind`, found by its type bytes.
fn find_box<'a>(bytes: &'a [u8], kind: &[u8; 4]) -> Option<&'a [u8]> {
    let at = bytes.windows(4).position(|w| w == kind)?;
    let size = u32_at(bytes, at.checked_sub(4)?)? as usize;
    bytes.get(at + 4..(at - 4).checked_add(size)?)
}

fn u32_at(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_be_bytes(b.get(i..i + 4)?.try_into().ok()?))
}

fn u64_at(b: &[u8], i: usize) -> Option<u64> {
    Some(u64::from_be_bytes(b.get(i..i + 8)?.try_into().ok()?))
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    /// Decodes what `afconvert` encodes to the same length `afconvert` decodes it to.
    #[tokio::test]
    async fn a_macs_playback_decodes_to_its_own_length() {
        let dir = tempfile::tempdir().unwrap();
        let wav = dir.path().join("in.wav");
        let tone: Vec<i16> = (0..48_000).map(|i| ((i as f32 * 0.05).sin() * 6_000.0) as i16).collect();
        crate::wav::write_i16_mono_16k(&wav, &tone).await.unwrap();
        let m4a = dir.path().join("playback.m4a");
        let ok = std::process::Command::new("/usr/bin/afconvert")
            .args(["-f", "m4af", "-d", "aac", "-b", "32000"])
            .arg(&wav)
            .arg(&m4a)
            .status()
            .unwrap()
            .success();
        assert!(ok);
        let back = dir.path().join("back.wav");
        std::process::Command::new("/usr/bin/afconvert")
            .args(["-f", "WAVE", "-d", "LEI16@16000"])
            .arg(&m4a)
            .arg(&back)
            .status()
            .unwrap();
        let reference = crate::wav::read_i16_mono_16k(&back).await.unwrap();

        let decoded = super::decode_16k_mono(&m4a).unwrap();
        assert_eq!(decoded.len(), reference.len());
        assert_eq!(decoded.len(), tone.len());
        assert!(decoded.iter().any(|s| s.unsigned_abs() > 1_000), "the tone survives");
    }
}

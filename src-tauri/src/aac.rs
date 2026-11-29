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

/// A 16 kHz AAC file's length in samples, from its headers alone. The sample
/// entry's channel count can't be trusted (Apple's encoder writes 2 for mono),
/// so mono is left for [`decode_16k_mono`] to check.
pub fn length_16k_mono(path: &Path) -> Option<u64> {
    let bytes = std::fs::read(path).ok()?;
    let t = Track::read(&bytes)?;
    if t.media_scale != 16_000 {
        return None;
    }
    let (skip, keep) = edit_window(&bytes).unwrap_or((0, None));
    Some(keep.unwrap_or_else(|| t.media_duration.saturating_sub(skip)))
}

/// The encoder's priming and padding: the samples to skip at the start and,
/// when the file says, how many to keep after them. Apple's encoder writes them
/// as iTunes gapless info, other encoders as an edit list.
fn edit_window(bytes: &[u8]) -> Option<(u64, Option<u64>)> {
    itunes_gapless(bytes).or_else(|| edit_list(bytes))
}

/// `iTunSMPB` in moov/udta/meta/ilst: hex fields, the second the priming and
/// the fourth the length.
fn itunes_gapless(bytes: &[u8]) -> Option<(u64, Option<u64>)> {
    let udta = path(bytes, &[b"moov", b"udta"])?;
    let meta = child(udta, b"meta")?;
    let ilst = child(meta.get(4..)?, b"ilst")?;
    let freeform = boxes(ilst).filter(|(kind, _)| kind == b"----").map(|(_, body)| body).find(|body| {
        child(body, b"name").and_then(|n| n.get(4..)) == Some(b"iTunSMPB".as_slice())
    })?;
    let text = child(freeform, b"data")?.get(8..)?;
    let fields: Vec<u64> = std::str::from_utf8(text)
        .ok()?
        .split_whitespace()
        .map(|f| u64::from_str_radix(f, 16))
        .collect::<Result<_, _>>()
        .ok()?;
    Some((*fields.get(1)?, fields.get(3).copied().filter(|n| *n > 0)))
}

fn edit_list(bytes: &[u8]) -> Option<(u64, Option<u64>)> {
    let movie_scale = timescale(path(bytes, &[b"moov", b"mvhd"])?)?;
    let trak = path(bytes, &[b"moov", b"trak"])?;
    let media_scale = Track::read(bytes)?.media_scale;
    let elst = path(trak, &[b"edts", b"elst"])?;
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

/// The first track's timescale and length.
struct Track {
    media_scale: u32,
    media_duration: u64,
}

impl Track {
    fn read(bytes: &[u8]) -> Option<Track> {
        let trak = path(bytes, &[b"moov", b"trak"])?;
        let mdia = child(trak, b"mdia")?;
        let mdhd = child(mdia, b"mdhd")?;
        let media_duration = match *mdhd.first()? {
            1 => u64_at(mdhd, 24)?,
            _ => u32_at(mdhd, 16)? as u64,
        };
        Some(Track { media_scale: timescale(mdhd)?, media_duration })
    }
}

/// The timescale of an `mvhd` or `mdhd` body.
fn timescale(body: &[u8]) -> Option<u32> {
    u32_at(body, if *body.first()? == 1 { 20 } else { 12 })
}

/// The boxes laid end to end in `buf`, as (type, body).
fn boxes(buf: &[u8]) -> impl Iterator<Item = ([u8; 4], &[u8])> {
    let mut at = 0usize;
    std::iter::from_fn(move || {
        let size = u32_at(buf, at)? as u64;
        let kind: [u8; 4] = buf.get(at + 4..at + 8)?.try_into().ok()?;
        let (header, size) = match size {
            0 => (8, (buf.len() - at) as u64),
            1 => (16, u64_at(buf, at + 8)?),
            n => (8, n),
        };
        let end = at.checked_add(usize::try_from(size).ok()?)?;
        if size < header as u64 || end > buf.len() {
            return None;
        }
        let body = &buf[at + header..end];
        at = end;
        Some((kind, body))
    })
}

fn child<'a>(buf: &'a [u8], kind: &[u8; 4]) -> Option<&'a [u8]> {
    boxes(buf).find(|(k, _)| k == kind).map(|(_, body)| body)
}

fn path<'a>(buf: &'a [u8], kinds: &[&[u8; 4]]) -> Option<&'a [u8]> {
    kinds.iter().try_fold(buf, |inner, kind| child(inner, kind))
}

fn u32_at(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_be_bytes(b.get(i..i.checked_add(4)?)?.try_into().ok()?))
}

fn u64_at(b: &[u8], i: usize) -> Option<u64> {
    Some(u64::from_be_bytes(b.get(i..i.checked_add(8)?)?.try_into().ok()?))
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
        assert_eq!(super::length_16k_mono(&m4a), Some(tone.len() as u64), "the headers agree");
        assert!(decoded.iter().any(|s| s.unsigned_abs() > 1_000), "the tone survives");
    }
}

#[cfg(test)]
mod box_tests {
    use super::*;

    fn bx(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
        let mut out = ((body.len() + 8) as u32).to_be_bytes().to_vec();
        out.extend_from_slice(kind);
        out.extend_from_slice(body);
        out
    }

    fn full_v0(fields: &[u32]) -> Vec<u8> {
        let mut out = vec![0u8; 4];
        for f in fields {
            out.extend_from_slice(&f.to_be_bytes());
        }
        out
    }

    /// An `mdat` holding the bytes `elst` ahead of a moov with an edit list.
    fn file_with_edit_list() -> Vec<u8> {
        let mvhd = bx(b"mvhd", &full_v0(&[0, 0, 1000, 3000]));
        let mdhd = bx(b"mdhd", &full_v0(&[0, 0, 16_000, 50_176]));
        let elst = bx(b"elst", &full_v0(&[1, 3000, 2112, 0x0001_0000]));
        let trak = bx(b"trak", &[bx(b"edts", &elst), bx(b"mdia", &mdhd)].concat());
        let moov = bx(b"moov", &[mvhd, trak].concat());
        let mdat = bx(b"mdat", b"\0\0\0\x10elst\0\0\0\0\xff\xff\xff\xff");
        [bx(b"ftyp", b"M4A "), mdat, moov].concat()
    }

    #[test]
    fn the_edit_list_is_read_from_the_track_not_from_the_audio() {
        assert_eq!(edit_window(&file_with_edit_list()), Some((2112, Some(48_000))));
    }

    #[test]
    fn a_truncated_box_ends_the_walk() {
        let mut file = file_with_edit_list();
        file.truncate(file.len() - 3);
        assert_eq!(edit_window(&file), None);
        assert_eq!(boxes(&[0, 0, 0, 4, b'f', b'r']).count(), 0);
    }
}

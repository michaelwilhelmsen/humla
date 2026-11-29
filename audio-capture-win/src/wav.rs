//! 16-bit PCM WAV writer: the 16 kHz mono files the app reads.

use std::fs::File;
use std::io::{self, BufWriter, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

pub const TARGET_RATE: u32 = 16_000;

pub struct WavWriter {
    out: BufWriter<File>,
    path: PathBuf,
    channels: u16,
    data_bytes: u64,
}

impl WavWriter {
    pub fn create(path: &Path, rate: u32, channels: u16) -> io::Result<Self> {
        let file = File::create(path)?;
        let mut w = Self { out: BufWriter::new(file), path: path.to_path_buf(), channels, data_bytes: 0 };
        w.write_header(rate)?;
        Ok(w)
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    fn write_header(&mut self, rate: u32) -> io::Result<()> {
        let block_align = self.channels * 2;
        let o = &mut self.out;
        o.write_all(b"RIFF")?;
        o.write_all(&0u32.to_le_bytes())?;
        o.write_all(b"WAVE")?;
        o.write_all(b"fmt ")?;
        o.write_all(&16u32.to_le_bytes())?;
        o.write_all(&1u16.to_le_bytes())?;
        o.write_all(&self.channels.to_le_bytes())?;
        o.write_all(&rate.to_le_bytes())?;
        o.write_all(&(rate * block_align as u32).to_le_bytes())?;
        o.write_all(&block_align.to_le_bytes())?;
        o.write_all(&16u16.to_le_bytes())?;
        o.write_all(b"data")?;
        o.write_all(&0u32.to_le_bytes())?;
        Ok(())
    }

    /// Interleaved float samples, clipped to [-1, 1].
    pub fn write(&mut self, samples: &[f32]) -> io::Result<()> {
        let mut bytes = Vec::with_capacity(samples.len() * 2);
        for &s in samples {
            bytes.extend_from_slice(&to_i16(s).to_le_bytes());
        }
        self.out.write_all(&bytes)?;
        self.data_bytes += bytes.len() as u64;
        Ok(())
    }

    /// Patch the RIFF and data sizes and close the file.
    pub fn finish(mut self) -> io::Result<()> {
        let data = self.data_bytes.min(u32::MAX as u64 - 36) as u32;
        self.out.flush()?;
        let mut f = self.out.into_inner().map_err(|e| e.into_error())?;
        f.seek(SeekFrom::Start(4))?;
        f.write_all(&(36 + data).to_le_bytes())?;
        f.seek(SeekFrom::Start(40))?;
        f.write_all(&data.to_le_bytes())?;
        f.sync_all().ok();
        Ok(())
    }
}

pub fn to_i16(s: f32) -> i16 {
    if s.is_nan() {
        return 0;
    }
    (s * 32768.0).round().clamp(-32768.0, 32767.0) as i16
}

#[cfg(test)]
pub fn read_i16_mono(path: &Path) -> (u32, Vec<i16>) {
    let b = std::fs::read(path).unwrap();
    assert_eq!(&b[0..4], b"RIFF");
    assert_eq!(&b[8..12], b"WAVE");
    let riff = u32::from_le_bytes(b[4..8].try_into().unwrap()) as usize;
    assert_eq!(riff + 8, b.len());
    let rate = u32::from_le_bytes(b[24..28].try_into().unwrap());
    let len = u32::from_le_bytes(b[40..44].try_into().unwrap()) as usize;
    let s = b[44..44 + len].chunks(2).map(|c| i16::from_le_bytes([c[0], c[1]])).collect();
    (rate, s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_a_readable_header_and_samples() {
        let dir = crate::testutil::tempdir("wav");
        let p = dir.join("a.wav");
        let mut w = WavWriter::create(&p, TARGET_RATE, 1).unwrap();
        w.write(&[0.0, 0.5, -1.0, 2.0]).unwrap();
        w.finish().unwrap();
        let (rate, s) = read_i16_mono(&p);
        assert_eq!(rate, 16_000);
        assert_eq!(s, vec![0, 16384, -32768, 32767]);
    }
}

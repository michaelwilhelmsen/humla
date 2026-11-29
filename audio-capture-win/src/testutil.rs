//! Helpers shared by the unit tests.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

pub fn tempdir(tag: &str) -> PathBuf {
    static N: AtomicU32 = AtomicU32::new(0);
    let dir = std::env::temp_dir().join(format!(
        "humla-capture-test-{}-{}-{}",
        std::process::id(),
        tag,
        N.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// A 440 Hz sine at 16 kHz whose peak is `amp`.
pub fn tone(amp: f32, n: usize) -> Vec<f32> {
    (0..n).map(|k| (2.0 * std::f32::consts::PI * 440.0 * k as f32 / 16_000.0).sin() * amp).collect()
}

pub fn write_test_wav<const N: usize>(path: &Path, rate: u32, frames: &[[f32; N]]) {
    let mut w = crate::wav::WavWriter::create(path, rate, N as u16).unwrap();
    let flat: Vec<f32> = frames.iter().flat_map(|f| f.iter().copied()).collect();
    w.write(&flat).unwrap();
    w.finish().unwrap();
}

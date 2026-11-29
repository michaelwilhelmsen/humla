//! Raw device packets to mono float.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SampleFormat {
    F32,
    /// Signed integer in a container of `bits` (16, 24 or 32), left-justified.
    Int { bits: u16 },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Downmix {
    /// Mean of every channel.
    Average,
    /// Channel 0 only: an interface's other inputs say nothing about where the mic is.
    First,
    /// Mean of front left, front right and centre, for a surround output.
    FrontThree,
}

impl Downmix {
    /// The mic averages mono/stereo and takes input 1 of a multichannel
    /// interface, as the Swift sidecar does. System audio averages stereo and
    /// keeps the front three channels of a surround mix, where dialogue sits.
    pub fn for_source(is_mic: bool, channels: usize) -> Self {
        match (is_mic, channels) {
            (_, 0..=2) => Downmix::Average,
            (true, _) => Downmix::First,
            (false, _) => Downmix::FrontThree,
        }
    }
}

/// Interleaved little-endian bytes to one float per frame.
pub fn to_mono(bytes: &[u8], format: SampleFormat, channels: usize, mix: Downmix) -> Vec<f32> {
    let channels = channels.max(1);
    let width = match format {
        SampleFormat::F32 => 4,
        SampleFormat::Int { bits } => (bits as usize).div_ceil(8),
    };
    let frame_bytes = width * channels;
    if frame_bytes == 0 {
        return Vec::new();
    }
    let used: &[usize] = match mix {
        Downmix::First => &[0],
        Downmix::FrontThree if channels >= 3 => &[0, 1, 2],
        _ => &[],
    };
    bytes
        .chunks_exact(frame_bytes)
        .map(|frame| {
            let sample = |c: usize| decode(&frame[c * width..(c + 1) * width], format);
            if used.is_empty() {
                (0..channels).map(sample).sum::<f32>() / channels as f32
            } else {
                used.iter().map(|&c| sample(c)).sum::<f32>() / used.len() as f32
            }
        })
        .collect()
}

fn decode(b: &[u8], format: SampleFormat) -> f32 {
    match format {
        SampleFormat::F32 => f32::from_le_bytes([b[0], b[1], b[2], b[3]]),
        SampleFormat::Int { bits: 16 } => i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0,
        SampleFormat::Int { bits: 24 } => {
            let v = i32::from_le_bytes([0, b[0], b[1], b[2]]);
            v as f32 / 2_147_483_648.0
        }
        SampleFormat::Int { .. } => {
            let v = i32::from_le_bytes([b[0], b[1], b[2], b[3]]);
            v as f32 / 2_147_483_648.0
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn f32_bytes(v: &[f32]) -> Vec<u8> {
        v.iter().flat_map(|s| s.to_le_bytes()).collect()
    }

    #[test]
    fn stereo_float_is_averaged() {
        let b = f32_bytes(&[0.5, 0.1, -0.2, -0.4]);
        assert_eq!(to_mono(&b, SampleFormat::F32, 2, Downmix::Average), vec![0.3, -0.3]);
    }

    #[test]
    fn integer_widths() {
        let b: Vec<u8> = [16384i16, -32768].iter().flat_map(|s| s.to_le_bytes()).collect();
        assert_eq!(to_mono(&b, SampleFormat::Int { bits: 16 }, 1, Downmix::Average), vec![0.5, -1.0]);
        // 24-bit 0x400000 = half scale.
        let b = vec![0x00, 0x00, 0x40];
        assert_eq!(to_mono(&b, SampleFormat::Int { bits: 24 }, 1, Downmix::Average), vec![0.5]);
        let b = (i32::MIN / 2).to_le_bytes().to_vec();
        assert_eq!(to_mono(&b, SampleFormat::Int { bits: 32 }, 1, Downmix::Average), vec![-0.5]);
    }

    #[test]
    fn multichannel_choices() {
        let frame = [0.9f32, 0.3, 0.6, 0.0, 0.0, 0.0];
        let b = f32_bytes(&frame);
        assert_eq!(to_mono(&b, SampleFormat::F32, 6, Downmix::for_source(true, 6)), vec![0.9]);
        let m = to_mono(&b, SampleFormat::F32, 6, Downmix::for_source(false, 6));
        assert!((m[0] - 0.6).abs() < 1e-6);
        assert_eq!(Downmix::for_source(true, 2), Downmix::Average);
    }

    #[test]
    fn a_partial_frame_is_ignored() {
        let b = f32_bytes(&[0.5, 0.5, 0.25]);
        assert_eq!(to_mono(&b, SampleFormat::F32, 2, Downmix::Average).len(), 1);
    }
}

use crate::models::{community1_present, EMBEDDING, SEGMENTATION};
use crate::output::Segment;
use crate::segments::{exclusive, sherpa_cluster_threshold, sherpa_num_clusters, Raw};
use sherpa_onnx::{
    FastClusteringConfig, LinearResampler, OfflineSpeakerDiarization, OfflineSpeakerDiarizationConfig,
    OfflineSpeakerSegmentationModelConfig, OfflineSpeakerSegmentationPyannoteModelConfig,
    SpeakerEmbeddingExtractorConfig,
};
use std::path::Path;

/// FluidAudio's community-1 step: a 10 s window every 2 s.
const WINDOW_SHIFT_RATIO: f32 = 0.2;

pub fn run(
    models: &Path,
    wav: &Path,
    num_speakers: Option<u32>,
    threshold: Option<f64>,
) -> Result<Vec<Segment>, String> {
    // Loading a missing model must not download it here, after a recording stopped.
    if !community1_present(models) {
        return Err("Community-1 model not downloaded".into());
    }
    let (samples, rate) = read_mono(wav)?;
    if samples.is_empty() {
        return Ok(Vec::new());
    }

    let threads = std::thread::available_parallelism().map(|n| n.get().min(8)).unwrap_or(4) as i32;
    let debug = std::env::var_os("HUMLA_DIARIZE_DEBUG").is_some();
    let path = |name: &str| Some(models.join(name).to_string_lossy().into_owned());
    // Segments shorter than 1 s are dropped and pauses shorter than 0.5 s
    // inside one speaker's turn are closed, as on the Mac.
    let config = OfflineSpeakerDiarizationConfig {
        segmentation: OfflineSpeakerSegmentationModelConfig {
            pyannote: OfflineSpeakerSegmentationPyannoteModelConfig {
                model: path(SEGMENTATION.name),
                window_shift_ratio: WINDOW_SHIFT_RATIO,
            },
            num_threads: threads,
            debug,
            ..Default::default()
        },
        embedding: SpeakerEmbeddingExtractorConfig {
            model: path(EMBEDDING.name),
            num_threads: threads,
            ..Default::default()
        },
        clustering: FastClusteringConfig {
            num_clusters: sherpa_num_clusters(num_speakers),
            threshold: sherpa_cluster_threshold(threshold),
            compute_confidence: false,
        },
        min_duration_on: 1.0,
        min_duration_off: 0.5,
    };
    let sd = OfflineSpeakerDiarization::create(&config)
        .ok_or("sherpa-onnx could not load the diarization models")?;

    let want = sd.sample_rate();
    let samples = if rate == want {
        samples
    } else {
        let r = LinearResampler::create(rate, want)
            .ok_or_else(|| format!("cannot resample {rate} Hz to {want} Hz"))?;
        r.resample(&samples, true)
    };

    let result = sd.process(&samples).ok_or("sherpa-onnx diarization failed")?;
    let raw: Vec<Raw> = result
        .sort_by_start_time()
        .into_iter()
        .map(|s| Raw { start: s.start, end: s.end, speaker: s.speaker })
        .collect();
    if debug {
        for r in &raw {
            eprintln!("raw S{} {:.2}-{:.2}", r.speaker + 1, r.start, r.end);
        }
    }
    Ok(exclusive(&raw))
}

/// A WAV as mono f32 in [-1, 1], with its sample rate.
fn read_mono(path: &Path) -> Result<(Vec<f32>, i32), String> {
    let reader = hound::WavReader::open(path).map_err(|e| format!("open {}: {e}", path.display()))?;
    let spec = reader.spec();
    let channels = usize::from(spec.channels.max(1));
    let interleaved: Vec<f32> = match spec.sample_format {
        hound::SampleFormat::Float => reader
            .into_samples::<f32>()
            .collect::<Result<_, _>>()
            .map_err(|e| format!("read {}: {e}", path.display()))?,
        hound::SampleFormat::Int => {
            let scale = 1.0 / (1u64 << (spec.bits_per_sample.clamp(1, 32) - 1)) as f32;
            reader
                .into_samples::<i32>()
                .map(|s| s.map(|v| v as f32 * scale))
                .collect::<Result<_, _>>()
                .map_err(|e| format!("read {}: {e}", path.display()))?
        }
    };
    let mono = if channels == 1 {
        interleaved
    } else {
        interleaved.chunks(channels).map(|c| c.iter().sum::<f32>() / c.len() as f32).collect()
    };
    let rate = i32::try_from(spec.sample_rate).map_err(|_| "sample rate out of range".to_string())?;
    Ok((mono, rate))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pcm16_stereo_wav_reads_as_scaled_mono() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.wav");
        let spec = hound::WavSpec {
            channels: 2,
            sample_rate: 16_000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut w = hound::WavWriter::create(&p, spec).unwrap();
        for s in [16384i16, 0, -32768, -32768] {
            w.write_sample(s).unwrap();
        }
        w.finalize().unwrap();
        let (mono, rate) = read_mono(&p).unwrap();
        assert_eq!(rate, 16_000);
        assert_eq!(mono, vec![0.25, -1.0]);
    }

    #[test]
    fn a_missing_model_is_an_error_not_a_download() {
        let dir = tempfile::tempdir().unwrap();
        let err = run(dir.path(), &dir.path().join("x.wav"), None, None).unwrap_err();
        assert_eq!(err, "Community-1 model not downloaded");
    }
}

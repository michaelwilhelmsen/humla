use crate::output::Segment;

/// The stored `community1_threshold` when the app passes none.
pub const DEFAULT_STORED_THRESHOLD: f64 = 0.5;

/// Converts community-1's stored clustering threshold to sherpa-onnx's.
///
/// Humla stores a cosine-similarity cutoff, where higher means more speakers.
/// sherpa-onnx cuts its complete-linkage tree at a cosine distance, 1 − s, where
/// higher means fewer, and refuses a negative one.
pub fn sherpa_cluster_threshold(stored: Option<f64>) -> f32 {
    let s = stored.filter(|v| !v.is_nan()).unwrap_or(DEFAULT_STORED_THRESHOLD);
    let similarity = s.clamp(-1.0, 1.0);
    (1.0 - similarity).max(0.01) as f32
}

/// sherpa-onnx's `num_clusters`: a count when the note has one, else -1, which
/// makes it cluster by threshold.
pub fn sherpa_num_clusters(num_speakers: Option<u32>) -> i32 {
    num_speakers.filter(|n| *n > 0).map(|n| n.min(i32::MAX as u32) as i32).unwrap_or(-1)
}

/// A raw segment from sherpa-onnx: seconds and a 0-based cluster.
#[derive(Clone, Copy, Debug)]
pub struct Raw {
    pub start: f32,
    pub end: f32,
    pub speaker: i32,
}

/// Turns sherpa-onnx's segments, which overlap where two people talk at once,
/// into non-overlapping ones, so each word maps to exactly one speaker. Where
/// segments overlap, the shortest active one holds the time, which keeps a
/// backchannel inside a monologue as its own turn. Speakers are named `S1`,
/// `S2`, … as FluidAudio's community-1 names them.
pub fn exclusive(raw: &[Raw]) -> Vec<Segment> {
    let segs: Vec<(u64, u64, i32)> = raw
        .iter()
        .filter(|r| r.start.is_finite() && r.end.is_finite())
        .map(|r| (to_ms(r.start), to_ms(r.end), r.speaker))
        .filter(|(s, e, _)| e > s)
        .collect();
    let mut bounds: Vec<u64> = segs.iter().flat_map(|(s, e, _)| [*s, *e]).collect();
    bounds.sort_unstable();
    bounds.dedup();

    let mut out: Vec<Segment> = Vec::new();
    for w in bounds.windows(2) {
        let (a, b) = (w[0], w[1]);
        let winner = segs
            .iter()
            .filter(|(s, e, _)| *s <= a && *e >= b)
            .min_by_key(|(s, e, spk)| (e - s, *s, *spk));
        let Some(&(_, _, speaker)) = winner else { continue };
        let id = format!("S{}", speaker + 1);
        match out.last_mut() {
            Some(last) if last.speaker_id == id && last.end_ms == a => last.end_ms = b,
            _ => out.push(Segment { start_ms: a, end_ms: b, speaker_id: id }),
        }
    }
    out
}

fn to_ms(seconds: f32) -> u64 {
    (f64::from(seconds) * 1000.0).round().max(0.0) as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    fn raw(start: f32, end: f32, speaker: i32) -> Raw {
        Raw { start, end, speaker }
    }

    fn seg(start_ms: u64, end_ms: u64, id: &str) -> Segment {
        Segment { start_ms, end_ms, speaker_id: id.into() }
    }

    #[test]
    fn a_higher_stored_threshold_gives_a_smaller_distance_so_more_speakers() {
        let low = sherpa_cluster_threshold(Some(0.3));
        let mid = sherpa_cluster_threshold(Some(0.5));
        let high = sherpa_cluster_threshold(Some(0.7));
        assert!(high < mid && mid < low, "{low} {mid} {high}");
        assert!((mid - 0.5).abs() < 1e-6);
        assert!((high - 0.3).abs() < 1e-6);
        assert!((low - 0.7).abs() < 1e-6);
    }

    #[test]
    fn the_threshold_defaults_and_stays_in_range() {
        assert_eq!(sherpa_cluster_threshold(None), sherpa_cluster_threshold(Some(0.5)));
        assert_eq!(sherpa_cluster_threshold(Some(f64::NAN)), sherpa_cluster_threshold(Some(0.5)));
        assert!((sherpa_cluster_threshold(Some(1.0)) - 0.01).abs() < 1e-6);
        assert!((sherpa_cluster_threshold(Some(7.0)) - 0.01).abs() < 1e-6);
        assert!((sherpa_cluster_threshold(Some(-3.0)) - 2.0).abs() < 1e-6);
    }

    #[test]
    fn a_count_fixes_the_clusters_and_auto_clusters_by_threshold() {
        assert_eq!(sherpa_num_clusters(None), -1);
        assert_eq!(sherpa_num_clusters(Some(0)), -1);
        assert_eq!(sherpa_num_clusters(Some(1)), 1);
        assert_eq!(sherpa_num_clusters(Some(12)), 12);
    }

    #[test]
    fn non_overlapping_segments_pass_through_named_from_s1() {
        assert_eq!(
            exclusive(&[raw(0.0, 1.5, 0), raw(2.0, 3.25, 1), raw(3.25, 4.0, 0)]),
            vec![seg(0, 1500, "S1"), seg(2000, 3250, "S2"), seg(3250, 4000, "S1")]
        );
    }

    #[test]
    fn a_backchannel_inside_a_monologue_stays_its_own_turn() {
        assert_eq!(
            exclusive(&[raw(0.0, 10.0, 0), raw(4.0, 5.0, 1)]),
            vec![seg(0, 4000, "S1"), seg(4000, 5000, "S2"), seg(5000, 10000, "S1")]
        );
    }

    #[test]
    fn a_partial_overlap_goes_to_the_shorter_turn() {
        assert_eq!(
            exclusive(&[raw(0.0, 3.0, 0), raw(2.0, 9.0, 1)]),
            vec![seg(0, 3000, "S1"), seg(3000, 9000, "S2")]
        );
    }

    #[test]
    fn output_never_overlaps_and_same_speaker_pieces_join() {
        let out = exclusive(&[
            raw(0.0, 2.0, 0),
            raw(1.0, 2.5, 0),
            raw(1.5, 6.0, 1),
            raw(5.0, 7.0, 2),
            raw(0.5, 0.5, 1),
        ]);
        for w in out.windows(2) {
            assert!(w[0].end_ms <= w[1].start_ms, "{out:?}");
            assert!(!(w[0].speaker_id == w[1].speaker_id && w[0].end_ms == w[1].start_ms), "{out:?}");
        }
        assert_eq!(out.first().unwrap().speaker_id, "S1");
    }

    #[test]
    fn nothing_in_gives_nothing_out() {
        assert!(exclusive(&[]).is_empty());
        assert!(exclusive(&[raw(f32::NAN, 1.0, 0)]).is_empty());
    }
}

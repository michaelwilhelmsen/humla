//! Keeps a stream's frame index on the shared clock. Each segment (start,
//! resume, device change) is anchored at a clock time; a packet stamped later
//! than where the stream has got to is preceded by silence, one stamped
//! earlier loses its overlapping head, and a stream that delivers nothing
//! (loopback while nothing plays) is filled with silence as the clock runs.
//! Both streams anchored at the same instant then share frame 0.
//!
//! Times are in 100 ns units, the unit of WASAPI's QPC packet stamps.

pub const HNS_PER_SEC: i64 = 10_000_000;
/// Drift or jitter below this is left alone.
pub const CORRECTION_THRESHOLD: i64 = 200_000; // 20 ms

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Plan {
    /// Silent frames to write before the packet.
    pub fill: u64,
    /// Frames to drop from the packet's head.
    pub skip: u64,
    /// Frames of the packet to keep after the skip.
    pub take: u64,
}

pub struct Timeline {
    rate: u64,
    anchor: Option<i64>,
    frames: u64,
}

impl Timeline {
    pub fn new(rate: u32) -> Self {
        Self { rate: rate.max(1) as u64, anchor: None, frames: 0 }
    }

    pub fn rate(&self) -> u32 {
        self.rate as u32
    }

    /// Start a segment at `time`.
    pub fn anchor_at(&mut self, time: i64) {
        self.anchor = Some(time);
        self.frames = 0;
    }

    /// Stop following the clock (a pause): nothing fills until the next anchor.
    pub fn release(&mut self) {
        self.anchor = None;
        self.frames = 0;
    }

    /// Continue at the same clock position on a device of another rate.
    pub fn change_rate(&mut self, rate: u32) {
        let end = self.end();
        self.rate = rate.max(1) as u64;
        if let Some(t) = end {
            self.anchor_at(t);
        }
    }

    /// Clock time just past the last frame placed.
    pub fn end(&self) -> Option<i64> {
        self.anchor.map(|a| a + self.frames_to_hns(self.frames))
    }

    fn frames_to_hns(&self, frames: u64) -> i64 {
        (frames as i128 * HNS_PER_SEC as i128 / self.rate as i128) as i64
    }

    fn hns_to_frames(&self, hns: i64) -> u64 {
        if hns <= 0 {
            0
        } else {
            (hns as i128 * self.rate as i128 / HNS_PER_SEC as i128) as u64
        }
    }

    /// Place a packet of `frames` stamped at `stamp` (`None` when the device
    /// flagged its stamp as bad, and `now` anchors an unanchored stream),
    /// keeping nothing at or after `limit`.
    pub fn place(&mut self, stamp: Option<i64>, now: i64, frames: u64, limit: Option<i64>) -> Plan {
        let mut plan = Plan { fill: 0, skip: 0, take: frames };
        match (self.end(), stamp) {
            (None, Some(s)) => self.anchor_at(s),
            (None, None) => self.anchor_at(now),
            (Some(end), Some(s)) => {
                let delta = s - end;
                if delta > CORRECTION_THRESHOLD {
                    plan.fill = self.hns_to_frames(delta);
                } else if delta < -CORRECTION_THRESHOLD {
                    plan.skip = self.hns_to_frames(-delta).min(frames);
                    plan.take = frames - plan.skip;
                }
            }
            (Some(_), None) => {}
        }
        if let (Some(limit), Some(end)) = (limit, self.end()) {
            let room = self.hns_to_frames(limit - end);
            plan.fill = plan.fill.min(room);
            plan.take = plan.take.min(room - plan.fill);
        }
        self.frames += plan.fill + plan.take;
        plan
    }

    /// Silent frames that bring the stream up to `time`.
    pub fn fill_to(&mut self, time: i64) -> u64 {
        let Some(end) = self.end() else { return 0 };
        let n = self.hns_to_frames(time - end);
        self.frames += n;
        n
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MS: i64 = 10_000;

    #[test]
    fn leading_silence_from_the_shared_anchor() {
        let mut t = Timeline::new(48_000);
        t.anchor_at(0);
        // The first packet arrives 300 ms after the anchor.
        let p = t.place(Some(300 * MS), 0, 480, None);
        assert_eq!(p, Plan { fill: 14_400, skip: 0, take: 480 });
        assert_eq!(t.end(), Some(310 * MS));
    }

    #[test]
    fn jitter_is_left_alone() {
        let mut t = Timeline::new(48_000);
        t.anchor_at(0);
        t.place(Some(0), 0, 480, None);
        let p = t.place(Some(25 * MS), 0, 480, None); // 15 ms late: under the threshold
        assert_eq!(p.fill, 0);
        assert_eq!(t.end(), Some(20 * MS));
    }

    #[test]
    fn an_early_packet_loses_its_overlap() {
        let mut t = Timeline::new(48_000);
        t.anchor_at(0);
        assert_eq!(t.fill_to(500 * MS), 24_000);
        let p = t.place(Some(400 * MS), 0, 9_600, None);
        assert_eq!(p, Plan { fill: 0, skip: 4_800, take: 4_800 });
        assert_eq!(t.end(), Some(600 * MS));
    }

    #[test]
    fn nothing_past_the_limit() {
        let mut t = Timeline::new(48_000);
        t.anchor_at(0);
        let p = t.place(Some(0), 0, 960, Some(10 * MS));
        assert_eq!(p.take, 480);
        let p = t.place(Some(30 * MS), 0, 480, Some(10 * MS));
        assert_eq!(p, Plan { fill: 0, skip: 0, take: 0 });
    }

    #[test]
    fn a_released_stream_anchors_on_its_next_packet() {
        let mut t = Timeline::new(16_000);
        t.anchor_at(0);
        t.place(Some(0), 0, 160, None);
        t.release();
        assert_eq!(t.fill_to(100 * MS), 0);
        let p = t.place(Some(900 * MS), 0, 160, None);
        assert_eq!(p.fill, 0);
        assert_eq!(t.end(), Some(910 * MS));
    }

    #[test]
    fn a_rate_change_keeps_the_position() {
        let mut t = Timeline::new(48_000);
        t.anchor_at(0);
        t.place(Some(0), 0, 4_800, None);
        t.change_rate(44_100);
        assert_eq!(t.end(), Some(100 * MS));
        let p = t.place(Some(1100 * MS), 0, 441, None);
        assert_eq!(p.fill, 44_100);
    }
}

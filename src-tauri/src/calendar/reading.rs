//! When the banner reads the calendar. A read costs processor time, and an
//! account that syncs reports a change for every event.

/// How long after a change it is read: the window reads one at once, and the
/// banner goes by that read when there is one.
const SETTLE: i64 = 3_000;
/// The least time between two reads.
const APART: i64 = 20_000;
/// How long a read lasts while no change is reported.
const LASTS: i64 = 30 * 60_000;

#[derive(Default)]
pub(super) struct Reading {
    /// When the last read began.
    last: Option<i64>,
    /// When the first change since then was reported.
    changed: Option<i64>,
    /// Humla had no access, so only a change is worth another read.
    shut_out: bool,
}

impl Reading {
    pub(super) fn changed(&mut self, now: i64) {
        self.changed.get_or_insert(now);
    }

    /// The read that began at `began` is done, with access or without.
    pub(super) fn done(&mut self, began: i64, has_access: bool) {
        self.last = Some(began);
        self.shut_out = !has_access;
        self.changed.take_if(|at| *at <= began);
    }

    /// The calendar never answered the read that began at `began`.
    pub(super) fn failed(&mut self, began: i64) {
        self.last = Some(began);
        self.changed(began);
    }

    pub(super) fn is_shut_out(&self) -> bool {
        self.shut_out
    }

    /// When to read next, if nothing changes before that.
    pub(super) fn due(&self) -> Option<i64> {
        match (self.last, self.changed) {
            (None, _) => Some(0),
            (Some(last), Some(changed)) => Some((changed + SETTLE).max(last + APART)),
            (Some(_), None) if self.shut_out => None,
            (Some(last), None) => Some(last + LASTS),
        }
    }

    /// Whether a banner can go out on what was read last.
    pub(super) fn is_fresh(&self, now: i64) -> bool {
        self.changed.is_none() && self.last.is_some_and(|last| now - last < APART)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_000_000;

    fn read_at(began: i64) -> Reading {
        let mut reading = Reading::default();
        reading.done(began, true);
        reading
    }

    #[test]
    fn it_reads_at_once_and_then_every_half_hour() {
        assert!(Reading::default().due().is_some_and(|at| at < NOW));
        assert_eq!(read_at(NOW).due(), Some(NOW + 30 * 60_000));
    }

    #[test]
    fn a_change_is_read_soon_but_a_sync_is_not_read_for_every_event() {
        let mut reading = read_at(NOW);
        let changed = NOW + 60_000;
        reading.changed(changed);
        assert_eq!(reading.due(), Some(changed + 3_000));

        reading.done(changed + 3_000, true);
        for event in 0..100 {
            reading.changed(changed + 3_001 + event);
        }
        assert_eq!(reading.due(), Some(changed + 23_000));
    }

    #[test]
    fn a_calendar_that_never_stops_changing_is_read_all_the_same() {
        let mut reading = read_at(NOW);
        let first = NOW + 60_000;
        for second in 0..10 {
            reading.changed(first + second * 1_000);
        }
        assert_eq!(reading.due(), Some(first + 3_000));
    }

    #[test]
    fn a_change_during_a_read_is_read_again_and_one_before_it_is_not() {
        let mut reading = read_at(NOW);
        reading.changed(NOW + 60_000);
        reading.done(NOW + 60_001, true);
        assert_eq!(reading.due(), Some(NOW + 60_001 + 30 * 60_000));

        reading.changed(NOW + 90_002);
        reading.done(NOW + 90_000, true);
        assert_eq!(reading.due(), Some(NOW + 110_000));
    }

    #[test]
    fn without_access_nothing_is_read_until_something_changes() {
        let mut reading = Reading::default();
        reading.done(NOW, false);
        assert_eq!(reading.due(), None);
        reading.changed(NOW + 60_000);
        assert_eq!(reading.due(), Some(NOW + 63_000));
    }

    #[test]
    fn a_calendar_that_did_not_answer_is_asked_again() {
        let mut reading = read_at(NOW);
        reading.failed(NOW + 60_000);
        assert_eq!(reading.due(), Some(NOW + 80_000));
        assert!(!reading.is_fresh(NOW + 60_001));
    }

    #[test]
    fn a_banner_goes_out_only_on_a_fresh_read() {
        let mut reading = read_at(NOW);
        assert!(reading.is_fresh(NOW + 19_999));
        assert!(!reading.is_fresh(NOW + 20_000));
        reading.changed(NOW + 1);
        assert!(!reading.is_fresh(NOW + 2));
    }
}

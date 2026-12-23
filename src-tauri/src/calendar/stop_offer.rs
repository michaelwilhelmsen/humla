//! The offer to stop a recording once its meeting was due to end, for a
//! meeting no app says the end of.

/// A recording past its meeting's scheduled end.
#[derive(Clone, PartialEq)]
#[cfg_attr(test, derive(Debug))]
pub(crate) struct Overdue {
    pub take: String,
    pub note_id: String,
    /// The meeting's, empty for one without.
    pub title: String,
    pub ends_at: i64,
}

impl Overdue {
    fn is(&self, other: &Overdue) -> bool {
        self.take == other.take && self.ends_at == other.ends_at
    }
}

/// The offer standing now, and whether its banner has been posted.
#[derive(Default)]
pub(super) struct StopOffer(Option<(Overdue, bool)>);

impl StopOffer {
    /// Takes in what is overdue now, and returns whether the offer changed.
    pub(super) fn update(&mut self, overdue: Option<Overdue>) -> bool {
        let same = match (&self.0, &overdue) {
            (Some((standing, _)), Some(now)) => standing.is(now),
            (None, None) => true,
            _ => false,
        };
        if !same {
            self.0 = overdue.map(|now| (now, false));
        }
        !same
    }

    pub(super) fn standing(&self) -> Option<&Overdue> {
        self.0.as_ref().map(|(overdue, _)| overdue)
    }

    pub(super) fn needs_banner(&self) -> bool {
        self.0.as_ref().is_some_and(|(_, posted)| !posted)
    }

    pub(super) fn posted(&mut self) {
        if let Some((_, posted)) = &mut self.0 {
            *posted = true;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn overdue(take: &str, ends_at: i64) -> Option<Overdue> {
        Some(Overdue { take: take.into(), note_id: "n".into(), title: "Weekly sync".into(), ends_at })
    }

    #[test]
    fn a_recording_past_its_meetings_end_is_offered_once() {
        let mut offer = StopOffer::default();
        assert!(!offer.update(None));
        assert!(offer.update(overdue("t1", 10)));
        assert!(offer.needs_banner());
        offer.posted();
        assert!(!offer.update(overdue("t1", 10)));
        assert!(!offer.needs_banner());
        assert_eq!(offer.standing().map(|o| o.title.as_str()), Some("Weekly sync"));
    }

    /// Someone moved the end while the meeting ran over.
    #[test]
    fn a_meeting_given_more_time_is_offered_again_at_its_new_end() {
        let mut offer = StopOffer::default();
        offer.update(overdue("t1", 10));
        offer.posted();
        assert!(offer.update(None));
        assert!(offer.standing().is_none() && !offer.needs_banner());
        assert!(offer.update(overdue("t1", 20)) && offer.needs_banner());
        offer.posted();
        assert!(offer.update(overdue("t1", 30)) && offer.needs_banner());
    }

    #[test]
    fn the_next_recording_gets_an_offer_of_its_own() {
        let mut offer = StopOffer::default();
        offer.update(overdue("t1", 10));
        offer.posted();
        assert!(offer.update(overdue("t2", 10)) && offer.needs_banner());
    }
}

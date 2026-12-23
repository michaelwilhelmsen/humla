//! The series the user turned the calendar banner off for. Kept on this Mac.

use serde::{Deserialize, Serialize};

use super::up_next::Meeting;

/// A silenced series, with the title Settings lists it under.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(Debug))]
pub(crate) struct Silenced {
    /// Every id it goes by: a copy on another calendar can have its own.
    pub series: Vec<String>,
    pub title: String,
}

pub(crate) fn is_silenced(meeting: &Meeting, stored: &[Silenced]) -> bool {
    stored.iter().any(|s| s.series.iter().any(|id| meeting.series.contains(id)))
}

/// What to store once the banner is off for `meeting`'s series.
pub(crate) fn silence(stored: &[Silenced], meeting: &Meeting) -> Vec<Silenced> {
    if meeting.series.is_empty() {
        return stored.to_vec();
    }
    let mut entry = Silenced { series: meeting.series.clone(), title: meeting.title.trim().to_owned() };
    let mut rest = Vec::new();
    for other in stored {
        if other.series.iter().any(|id| entry.series.contains(id)) {
            entry.series.extend(other.series.iter().filter(|id| !meeting.series.contains(id)).cloned());
        } else {
            rest.push(other.clone());
        }
    }
    rest.push(entry);
    rest
}

/// What to store once the banner is back for the series that goes by `id`.
pub(crate) fn undo(stored: &[Silenced], id: &str) -> Vec<Silenced> {
    stored.iter().filter(|s| !s.series.iter().any(|own| own == id)).cloned().collect()
}

#[cfg(test)]
mod tests {
    use super::super::up_next::fixture::{standup, weekly};
    use super::*;

    #[test]
    fn a_silenced_series_is_silent_at_every_occurrence() {
        let stored = silence(&[], &weekly(1));
        assert!(is_silenced(&weekly(1), &stored));
        assert!(is_silenced(&weekly(2), &stored));
        assert!(!is_silenced(&standup(1), &stored));
        assert_eq!(stored[0].title, "Weekly sync");
    }

    #[test]
    fn a_copy_on_another_calendar_is_the_same_series() {
        let both = Meeting { series: vec!["weekly".into(), "copy".into()], ..weekly(1) };
        let stored = silence(&[], &both);
        assert!(is_silenced(&Meeting { series: vec!["copy".into()], ..weekly(2) }, &stored));
        // Silenced again under another title and a third id, it stays one entry.
        let again = Meeting { series: vec!["third".into(), "copy".into()], title: "Sync".into(), ..weekly(2) };
        let stored = silence(&stored, &again);
        assert_eq!(stored.len(), 1);
        assert_eq!(stored[0].title, "Sync");
        assert!(is_silenced(&weekly(3), &stored));
    }

    #[test]
    fn undoing_brings_back_that_series_only() {
        let stored = silence(&silence(&[], &weekly(1)), &standup(1));
        let stored = undo(&stored, "weekly");
        assert!(!is_silenced(&weekly(1), &stored));
        assert!(is_silenced(&standup(1), &stored));
    }

    #[test]
    fn a_meeting_that_is_not_a_series_has_nothing_to_silence() {
        let once = Meeting { series: Vec::new(), ..weekly(1) };
        assert!(silence(&[], &once).is_empty());
        assert!(!is_silenced(&once, &silence(&[], &weekly(1))));
    }
}

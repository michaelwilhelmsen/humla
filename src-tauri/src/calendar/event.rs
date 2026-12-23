//! What Humla reads of an event in the user's calendar, and which of them it
//! treats as meetings.

/// Whose calendar an event is on, as far as the user can change it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Rights {
    /// The user's own, or one shared with them to edit.
    Own,
    /// One they can only look at.
    ReadOnly,
    /// One they run for someone else, where macOS calls that person "me".
    Managed,
}

/// Someone invited, cut down to what the rules ask.
#[derive(Clone, Copy)]
#[cfg_attr(test, derive(Debug))]
pub(crate) struct Guest {
    /// macOS recognises them as the user.
    pub me: bool,
    /// A room or a resource. A group address is people.
    pub place: bool,
    pub answer: Answer,
}

#[derive(Clone, Copy, PartialEq, Eq)]
#[cfg_attr(test, derive(Debug))]
pub(crate) enum Answer {
    Accepted,
    Declined,
    /// Tentative, or none yet.
    Open,
}

/// One occurrence of an event. It carries a title, so it has no `Debug` that
/// could reach a log.
#[derive(Clone)]
#[cfg_attr(test, derive(Debug))]
pub(crate) struct Event {
    /// See [`occurrence_key`].
    pub key: String,
    /// The [`series`] it is an occurrence of.
    pub series: Option<String>,
    /// The id of the calendar it is on.
    pub calendar: String,
    pub title: String,
    /// Epoch milliseconds.
    pub starts_at: i64,
    pub ends_at: i64,
    pub all_day: bool,
    pub cancelled: bool,
    pub guests: Vec<Guest>,
    /// Whether the organizer is the user, when there is one.
    pub organized_by_me: Option<bool>,
    /// The call it links to (`links::call`).
    pub call: Option<String>,
    pub rights: Rights,
    pub changed_at: Option<i64>,
}

impl Event {
    /// Worth a note: someone else is on it or it links to a call, and it is
    /// the user's to go to. macOS doesn't always recognise the user among the
    /// guests, so only a calendar they can't edit has to name them.
    pub(crate) fn is_meeting(&self) -> bool {
        (self.has_company() || self.call.is_some())
            && !self.all_day
            && match self.rights {
                Rights::Own => true,
                Rights::ReadOnly => self.names_me(),
                Rights::Managed => false,
            }
    }

    /// Cancelled, or the user has said no.
    pub(crate) fn is_off(&self) -> bool {
        self.cancelled || self.declined()
    }

    /// An organizer counts whether or not they are among the guests: some
    /// accounts leave them out.
    pub(crate) fn has_company(&self) -> bool {
        self.organized_by_me == Some(false) || self.guests.iter().any(|g| !g.me && !g.place)
    }

    pub(crate) fn names_me(&self) -> bool {
        self.organized_by_me == Some(true) || self.guests.iter().any(|g| g.me)
    }

    /// The user called it, or has said yes to it.
    pub(crate) fn is_mine(&self) -> bool {
        self.organized_by_me == Some(true)
            || self.guests.iter().any(|g| g.me && g.answer == Answer::Accepted)
    }

    /// Sorts the copies of an occurrence, the fullest first: it is the one
    /// shown, and it says whether the meeting is off. The key makes it the same
    /// one on every read.
    pub(crate) fn rank(&self) -> (bool, bool, bool, bool, String) {
        let own = self.rights == Rights::Own;
        (!self.has_company(), !own, self.is_off(), !self.names_me(), self.key.clone())
    }

    fn declined(&self) -> bool {
        let mut mine = self.guests.iter().filter(|g| g.me).peekable();
        mine.peek().is_some() && mine.all(|g| g.answer == Answer::Declined)
    }
}

/// A title or a name the way it is shown.
pub(crate) fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Seconds from 1970 to 2001, where `/RID=` counts from.
const COCOA_EPOCH: i64 = 978_307_200;
const SLOT_MARK: &str = "/RID=";

/// The key that finds one occurrence of an event again, on any calendar: a
/// one-off event's identifier, which survives being moved, or a series' with
/// the occurrence's original slot (Unix seconds). An edited occurrence can
/// carry that slot in its identifier already, and then `slot` may be the time
/// it was moved to.
pub(crate) fn occurrence_key(id: &str, recurring: bool, slot: i64) -> String {
    if recurring && !names_its_slot(id) {
        format!("{id}{SLOT_MARK}{}", slot - COCOA_EPOCH)
    } else {
        id.to_owned()
    }
}

/// What every occurrence of a recurring event's identifier has in common.
pub(crate) fn series(id: &str) -> &str {
    match id.rsplit_once(SLOT_MARK) {
        Some((series, _)) if names_its_slot(id) => series,
        _ => id,
    }
}

fn names_its_slot(id: &str) -> bool {
    id.rsplit_once(SLOT_MARK)
        .is_some_and(|(_, slot)| !slot.is_empty() && slot.bytes().all(|b| b.is_ascii_digit()))
}

#[cfg(test)]
pub(crate) mod fixture {
    use super::*;

    pub(crate) const ME: Guest = Guest { me: true, place: false, answer: Answer::Open };
    /// The user, who has said no.
    pub(crate) const NOT_ME: Guest = Guest { answer: Answer::Declined, ..ME };
    pub(crate) const KARI: Guest = Guest { me: false, ..ME };
    pub(crate) const ROOM: Guest = Guest { place: true, ..KARI };

    /// Half an hour the user blocked off, on their own calendar.
    pub(crate) fn hold(key: &str, starts_at: i64) -> Event {
        Event {
            key: key.to_owned(),
            series: None,
            calendar: "work".to_owned(),
            title: "Focus".to_owned(),
            starts_at,
            ends_at: starts_at + 30 * 60_000,
            all_day: false,
            cancelled: false,
            guests: Vec::new(),
            organized_by_me: None,
            call: None,
            rights: Rights::Own,
            changed_at: None,
        }
    }

    /// The same half hour with Kari.
    pub(crate) fn meeting(key: &str, starts_at: i64) -> Event {
        Event {
            title: "Weekly sync".to_owned(),
            guests: vec![ME, KARI],
            organized_by_me: Some(false),
            ..hold(key, starts_at)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::fixture::*;
    use super::*;

    const MEET: &str = "meet.google.com/abc-defg-hij";

    #[test]
    fn a_meeting_has_someone_else_on_it() {
        assert!(meeting("a", 0).is_meeting());
        assert!(!hold("a", 0).is_meeting());
        // Kari set it up, and her account left her out of the guest list.
        let one_to_one = Event { guests: vec![ME], ..meeting("a", 0) };
        assert!(one_to_one.is_meeting());
        // The user alone, or with a room, is still alone.
        let booked = Event { guests: vec![ME, ROOM], organized_by_me: Some(true), ..meeting("a", 0) };
        assert!(!booked.is_meeting());
    }

    #[test]
    fn a_call_link_is_enough() {
        let copied = Event { call: Some(MEET.to_owned()), ..hold("a", 0) };
        assert!(copied.is_meeting());
    }

    #[test]
    fn an_all_day_event_is_not_a_meeting() {
        assert!(!Event { all_day: true, ..meeting("a", 0) }.is_meeting());
    }

    #[test]
    fn a_meeting_the_user_called_or_said_yes_to_is_theirs() {
        assert!(!meeting("a", 0).is_mine());
        let accepted = vec![Guest { answer: Answer::Accepted, ..ME }, KARI];
        assert!(Event { guests: accepted, ..meeting("a", 0) }.is_mine());
        assert!(Event { organized_by_me: Some(true), ..meeting("a", 0) }.is_mine());
        // Kari's yes says nothing about the user.
        let hers = vec![ME, Guest { answer: Answer::Accepted, ..KARI }];
        assert!(!Event { guests: hers, ..meeting("a", 0) }.is_mine());
    }

    #[test]
    fn a_meeting_is_off_when_declined_or_cancelled() {
        let declined = Event { guests: vec![NOT_ME, KARI], ..meeting("a", 0) };
        assert!(declined.is_off());
        assert!(Event { cancelled: true, ..meeting("a", 0) }.is_off());
        assert!(!meeting("a", 0).is_off());
        // Kari declining doesn't take it off the user's day.
        let without_kari = Event { guests: vec![ME, Guest { answer: Answer::Declined, ..KARI }], ..meeting("a", 0) };
        assert!(!without_kari.is_off());
        // Invited at two addresses, and going with one of them.
        let twice = Event { guests: vec![NOT_ME, ME, KARI], ..meeting("a", 0) };
        assert!(!twice.is_off());
    }

    #[test]
    fn on_a_calendar_the_user_only_sees_it_has_to_name_them() {
        let theirs = Event {
            guests: vec![KARI],
            call: Some(MEET.to_owned()),
            rights: Rights::ReadOnly,
            ..meeting("a", 0)
        };
        assert!(!theirs.is_meeting());
        assert!(Event { guests: vec![ME, KARI], ..theirs.clone() }.is_meeting());
        assert!(Event { organized_by_me: Some(true), ..theirs.clone() }.is_meeting());
        // Their own don't have to: macOS can't always tell which guest they are.
        assert!(Event { rights: Rights::Own, ..theirs }.is_meeting());
    }

    #[test]
    fn a_calendar_run_for_someone_else_has_no_meetings_of_the_users() {
        assert!(!Event { rights: Rights::Managed, ..meeting("a", 0) }.is_meeting());
    }

    /// 2027-07-12 02:00 UTC, which macOS writes as `/RID=837050400`.
    const SLOT: i64 = 1_815_357_600;
    const HOUR: i64 = 3_600;

    #[test]
    fn a_one_off_event_keeps_its_key_when_it_moves() {
        assert_eq!(occurrence_key("4f1@google.com", false, SLOT), "4f1@google.com");
        assert_eq!(occurrence_key("4f1@google.com", false, SLOT + HOUR), "4f1@google.com");
    }

    #[test]
    fn an_occurrence_keeps_its_key_when_it_is_edited() {
        let before = occurrence_key("4f1@google.com", true, SLOT);
        assert_eq!(before, "4f1@google.com/RID=837050400");
        // Once moved, macOS adds the slot itself, and may give the new time.
        assert_eq!(occurrence_key("4f1@google.com/RID=837050400", true, SLOT + HOUR), before);
        // The other occurrences are other keys.
        assert_ne!(occurrence_key("4f1@google.com", true, SLOT + 7 * 24 * HOUR), before);
    }

    #[test]
    fn only_a_trailing_number_is_a_slot() {
        for id in ["a/RID=12/b", "a/RID=", "a/RID=x1"] {
            assert_eq!(occurrence_key(id, true, SLOT), format!("{id}/RID=837050400"));
            assert_eq!(series(id), id);
        }
    }

    #[test]
    fn every_occurrence_names_the_same_series() {
        assert_eq!(series("4f1@google.com"), "4f1@google.com");
        assert_eq!(series("4f1@google.com/RID=837050400"), "4f1@google.com");
    }
}

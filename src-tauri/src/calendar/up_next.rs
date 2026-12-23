//! Up next: the meetings on now and the ones after them, each listed once.

use serde::Serialize;

use super::event::{Event, Rights};

/// How many meetings are listed after those on now.
const AHEAD: usize = 3;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(Debug, PartialEq))]
pub(crate) struct Meeting {
    /// Every key the occurrence goes by, the shown event's first.
    pub keys: Vec<String>,
    pub title: String,
    /// Epoch milliseconds.
    pub starts_at: i64,
    pub ends_at: i64,
}

impl Meeting {
    /// `copies` has the one to show first.
    fn new(mut copies: Vec<Event>) -> Self {
        let mut keys: Vec<String> = Vec::new();
        for copy in &copies {
            if !keys.contains(&copy.key) {
                keys.push(copy.key.clone());
            }
        }
        let shown = copies.swap_remove(0);
        Meeting { keys, title: shown.title, starts_at: shown.starts_at, ends_at: shown.ends_at }
    }
}

pub(crate) fn list(mut events: Vec<Event>, now: i64) -> Vec<Meeting> {
    events.retain(|e| e.ends_at > now);
    let mut meetings = meetings(events);
    meetings.sort_by(|a, b| (a.starts_at, &a.keys).cmp(&(b.starts_at, &b.keys)));
    let on_now = meetings.partition_point(|m| m.starts_at <= now);
    meetings.truncate(on_now + AHEAD);
    meetings
}

/// The meetings among `events`, each once, however many copies there are and
/// whichever of them ties the others together.
fn meetings(mut events: Vec<Event>) -> Vec<Meeting> {
    events.retain(Event::is_meeting);
    // The fullest version comes first: it is the one shown, and it says whether
    // the meeting is off. The key makes it the same one on every read.
    events.sort_by_cached_key(|e| {
        let own = e.rights == Rights::Own;
        (!e.has_company(), !own, e.is_off(), !e.names_me(), e.key.clone())
    });
    let mut found: Vec<Vec<Event>> = Vec::new();
    for event in events {
        // Another calendar can still have the time it was moved from.
        if found.iter().flatten().any(|e| e.key == event.key && e.starts_at != event.starts_at) {
            continue;
        }
        let same = |copies: &[Event]| copies.iter().any(|copy| is_same(copy, &event));
        match found.iter().position(|copies| same(copies)) {
            // It can tie several of them together. The first has the fullest version.
            Some(first) => {
                let rest: Vec<_> = found.extract_if(first + 1.., |copies| same(copies)).flatten().collect();
                found[first].extend(rest);
                found[first].push(event);
            }
            None => found.push(vec![event]),
        }
    }
    found.into_iter().filter(|copies| !copies[0].is_off()).map(Meeting::new).collect()
}

/// The same occurrence, or on the same call from the same time: a copy in
/// another calendar can have a key of its own and none of the guests.
fn is_same(a: &Event, b: &Event) -> bool {
    a.key == b.key || (a.call.is_some() && a.call == b.call && a.starts_at == b.starts_at)
}

#[cfg(test)]
mod tests {
    use super::super::event::{fixture::*, Guest};
    use super::*;

    const HOUR: i64 = 3_600_000;
    /// The fixtures last half an hour, so 10:10 is during the one at 10.
    const TEN: i64 = 10 * HOUR;
    const NOW: i64 = TEN + 10 * 60_000;

    fn keys(meetings: &[Meeting]) -> Vec<Vec<&str>> {
        meetings.iter().map(|m| m.keys.iter().map(String::as_str).collect()).collect()
    }

    fn on_call(event: Event, call: &str) -> Event {
        Event { call: Some(call.to_owned()), ..event }
    }

    #[test]
    fn the_meeting_on_now_comes_first_until_it_ends() {
        let day = || {
            vec![
                meeting("14", TEN + 4 * HOUR),
                meeting("11", TEN + HOUR),
                meeting("09", TEN - HOUR),
                meeting("12", TEN + 2 * HOUR),
                meeting("10", TEN),
                meeting("13", TEN + 3 * HOUR),
            ]
        };
        assert_eq!(keys(&list(day(), NOW)), [["10"], ["11"], ["12"], ["13"]]);
        assert_eq!(keys(&list(day(), TEN + HOUR / 2)), [["11"], ["12"], ["13"]]);
    }

    #[test]
    fn only_meetings_are_listed() {
        assert!(list(vec![hold("focus", TEN)], NOW).is_empty());
    }

    #[test]
    fn a_meeting_on_two_calendars_is_listed_once_from_the_users_own() {
        let team = Event { rights: Rights::ReadOnly, title: "Busy".to_owned(), ..meeting("a", TEN) };
        for events in [vec![team.clone(), meeting("a", TEN)], vec![meeting("a", TEN), team]] {
            let listed = list(events, NOW);
            assert_eq!(keys(&listed), [["a"]]);
            assert_eq!(listed[0].title, "Weekly sync");
        }
    }

    #[test]
    fn a_copy_without_the_guests_is_the_same_meeting() {
        let invitation = on_call(meeting("invitation", TEN), "meet/abc");
        let copy = on_call(hold("copy", TEN), "meet/abc");
        for events in [vec![copy.clone(), invitation.clone()], vec![invitation, copy]] {
            let listed = list(events, NOW);
            assert_eq!(keys(&listed), [["invitation", "copy"]]);
            assert_eq!(listed[0].title, "Weekly sync");
        }
    }

    /// The invitation without a link that is recognised, the same occurrence on
    /// another calendar with one, and a copy with only the link in common.
    fn three_copies(key: &str) -> [Event; 3] {
        [
            meeting(key, TEN),
            Event { rights: Rights::ReadOnly, ..on_call(meeting(key, TEN), "meet/abc") },
            on_call(hold("copy", TEN), "meet/abc"),
        ]
    }

    #[test]
    fn a_copy_is_the_same_meeting_as_long_as_one_other_copy_says_so() {
        // The key decides which of two equally full ones is looked at first.
        for key in ["a", "z"] {
            let [invitation, linked, copy] = three_copies(key);
            // Without anyone on it, the linked one can come after the copy.
            let bare = Event { guests: Vec::new(), organized_by_me: Some(true), ..linked.clone() };
            for linked in [linked, bare] {
                let listed = list(vec![copy.clone(), linked, invitation.clone()], NOW);
                assert_eq!(keys(&listed), [[key, "copy"]]);
                assert_eq!(listed[0].title, "Weekly sync");
            }
        }
    }

    #[test]
    fn a_meeting_that_is_off_takes_every_copy_with_it() {
        let [invitation, linked, copy] = three_copies("a");
        let declined = Event { guests: vec![Guest { declined: true, ..ME }, KARI], ..invitation };
        assert!(list(vec![declined, linked, copy], NOW).is_empty());
    }

    #[test]
    fn a_meeting_that_took_over_the_room_from_one_that_moved_is_listed() {
        let moved = on_call(meeting("moved", TEN + HOUR), "meet/abc");
        // Another calendar still has the old time.
        let stale = Event { rights: Rights::ReadOnly, starts_at: TEN, ends_at: TEN + HOUR, ..moved.clone() };
        let next = on_call(meeting("next", TEN), "meet/abc");
        assert_eq!(keys(&list(vec![moved, stale, next], NOW)), [["next"], ["moved"]]);
    }

    #[test]
    fn a_meeting_that_is_off_takes_its_bare_copy_with_it() {
        let copy = || on_call(hold("copy", TEN), "meet/abc");
        let declined = Event { guests: vec![Guest { declined: true, ..ME }, KARI], ..meeting("a", TEN) };
        let cancelled = Event { cancelled: true, ..meeting("a", TEN) };
        for off in [declined, cancelled] {
            let off = on_call(off, "meet/abc");
            assert!(list(vec![off.clone(), copy()], NOW).is_empty());
            assert!(list(vec![copy(), off], NOW).is_empty());
        }
    }

    #[test]
    fn a_meeting_declined_at_one_address_can_be_on_at_another() {
        let declined = Event { guests: vec![Guest { declined: true, ..ME }, KARI], ..meeting("a", TEN) };
        // macOS doesn't recognise the user at the other one.
        let accepted = Event { guests: vec![KARI], ..meeting("b", TEN) };
        let invitations = [declined, accepted].map(|e| on_call(e, "meet/abc"));
        let listed = list(invitations.to_vec(), NOW);
        assert_eq!(keys(&listed), [["b", "a"]]);
    }

    #[test]
    fn two_meetings_at_once_are_both_listed() {
        assert_eq!(list(vec![meeting("a", TEN), meeting("b", TEN)], NOW).len(), 2);
        let calls = vec![on_call(meeting("a", TEN), "meet/abc"), on_call(meeting("b", TEN), "meet/xyz")];
        assert_eq!(list(calls, NOW).len(), 2);
        // One room, used twice.
        let room = vec![on_call(meeting("a", TEN), "meet/abc"), on_call(meeting("b", TEN + HOUR), "meet/abc")];
        assert_eq!(list(room, NOW).len(), 2);
    }

    #[test]
    fn a_moved_meeting_is_listed_though_one_calendar_still_has_the_old_time() {
        let stale = meeting("a", TEN - HOUR);
        let moved = Event { rights: Rights::ReadOnly, ..meeting("a", TEN + HOUR) };
        assert_eq!(list(vec![stale, moved], NOW)[0].starts_at, TEN + HOUR);
    }
}

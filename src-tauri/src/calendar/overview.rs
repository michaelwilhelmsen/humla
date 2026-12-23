//! The user's calendars as Settings → Calendar shows them: by account, with
//! what keeps one from being offered.

use serde::Serialize;

use super::event::{Event, Rights};
use super::switches::{self, Calendar, Kind, SwitchedOff};

/// An Exchange account this long without a change may have stopped syncing.
const QUIET_MS: i64 = 14 * 24 * 60 * 60 * 1000;

#[derive(Serialize)]
#[cfg_attr(test, derive(Debug, PartialEq))]
pub(crate) struct Account {
    pub id: String,
    pub title: String,
    /// An Exchange account with nothing changed lately. It can also just be
    /// quiet: EventKit doesn't report whether an account syncs.
    pub quiet: bool,
    pub calendars: Vec<Listed>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(Debug, PartialEq))]
pub(crate) struct Listed {
    pub id: String,
    pub title: String,
    pub on: bool,
    pub limit: Option<Limit>,
}

/// Why nothing on a calendar can be offered.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Limit {
    /// The user runs it for someone else.
    Managed,
    /// It is shared with them, and its events say nothing about who is invited.
    NoGuests,
}

/// `events` are those around `now`, on every calendar.
pub(crate) fn accounts(
    calendars: &[Calendar],
    stored: &[SwitchedOff],
    events: &[Event],
    now: i64,
) -> Vec<Account> {
    let mut shown: Vec<&Calendar> = calendars.iter().filter(|c| c.kind != Kind::Birthday).collect();
    let name = |title: &str| title.to_lowercase();
    // Those without a switch come last in their account.
    shown.sort_by_cached_key(|c| {
        (name(&c.account), c.account_id.clone(), !c.can_have_meetings(), name(&c.title), c.id.clone())
    });
    shown
        .chunk_by(|a, b| a.account_id == b.account_id)
        .map(|group| {
            let calendars: Vec<Listed> = group
                .iter()
                .map(|c| Listed {
                    id: c.id.clone(),
                    title: c.title.clone(),
                    on: switches::is_on(c, calendars, stored),
                    limit: limit(c, events),
                })
                .collect();
            Account {
                id: group[0].account_id.clone(),
                title: group[0].account.clone(),
                quiet: calendars.iter().any(|c| c.on) && is_quiet(group, events, now),
                calendars,
            }
        })
        .collect()
}

fn limit(calendar: &Calendar, events: &[Event]) -> Option<Limit> {
    match calendar.rights {
        Rights::Own => None,
        Rights::Managed => Some(Limit::Managed),
        Rights::ReadOnly => {
            let mut on_it = events.iter().filter(|e| e.calendar == calendar.id).peekable();
            let silent = |e: &Event| !e.names_me() && e.guests.iter().all(|g| g.place);
            (on_it.peek().is_some() && on_it.all(silent)).then_some(Limit::NoGuests)
        }
    }
}

fn is_quiet(account: &[&Calendar], events: &[Event], now: i64) -> bool {
    let newest = events
        .iter()
        .filter(|e| account.iter().any(|c| c.id == e.calendar))
        .filter_map(|e| e.changed_at)
        .max();
    account.iter().any(|c| c.kind == Kind::Exchange) && newest.is_none_or(|at| at < now - QUIET_MS)
}

#[cfg(test)]
mod tests {
    use super::super::event::fixture::{hold, meeting, ROOM};
    use super::super::switches::fixture::{calendar, exchange};
    use super::*;

    const DAY: i64 = 24 * 60 * 60 * 1000;
    const NOW: i64 = 1_000 * DAY;

    fn on_calendar(id: &str, event: Event) -> Event {
        Event { calendar: id.to_owned(), ..event }
    }

    fn limit(rights: Rights, events: &[Event]) -> Option<Limit> {
        let shared = Calendar { rights, ..calendar("1", "Team") };
        accounts(&[shared], &[], events, NOW)[0].calendars[0].limit
    }

    #[test]
    fn calendars_are_grouped_by_account_in_name_order() {
        let calendars = [
            calendar("1", "work"),
            exchange("2"),
            // A second account of the same name is still its own.
            Calendar { account_id: "exchange-2".to_owned(), ..exchange("3") },
            calendar("4", "Family"),
        ];
        let stored = switches::switch(&calendars, &[], &["4"], false);
        let listed: Vec<(String, Vec<(String, bool)>)> = accounts(&calendars, &stored, &[], NOW)
            .into_iter()
            .map(|a| (a.title, a.calendars.into_iter().map(|c| (c.title, c.on)).collect()))
            .collect();
        let row = |title: &str, on| (title.to_owned(), on);
        assert_eq!(
            listed,
            [
                ("Exchange".to_owned(), vec![row("Calendar", true)]),
                ("Exchange".to_owned(), vec![row("Calendar", true)]),
                ("Google".to_owned(), vec![row("Family", false), row("work", true)]),
            ]
        );
    }

    #[test]
    fn birthdays_are_left_out() {
        let birthdays = Calendar { kind: Kind::Birthday, ..calendar("1", "Birthdays") };
        assert!(accounts(&[birthdays], &[], &[], NOW).is_empty());
    }

    #[test]
    fn a_shared_calendar_whose_events_have_no_guests_is_explained() {
        let bare = [on_calendar("1", hold("a", NOW)), on_calendar("1", hold("b", NOW))];
        assert_eq!(limit(Rights::ReadOnly, &bare), Some(Limit::NoGuests));
        // One with guests shows that they arrive.
        let some = [on_calendar("1", hold("a", NOW)), on_calendar("1", meeting("b", NOW))];
        assert_eq!(limit(Rights::ReadOnly, &some), None);
        // Nothing on it, or guests on another calendar, says nothing either way.
        assert_eq!(limit(Rights::ReadOnly, &[]), None);
        assert_eq!(limit(Rights::ReadOnly, &[on_calendar("2", hold("a", NOW))]), None);
        // An organizer isn't an invitation, and a room isn't a guest.
        let organized = [on_calendar("1", Event { guests: vec![ROOM], ..meeting("a", NOW) })];
        assert_eq!(limit(Rights::ReadOnly, &organized), Some(Limit::NoGuests));
        // The user's own holds are just holds.
        assert_eq!(limit(Rights::Own, &bare), None);
    }

    #[test]
    fn a_calendar_run_for_someone_else_is_explained() {
        assert_eq!(limit(Rights::Managed, &[on_calendar("1", meeting("a", NOW))]), Some(Limit::Managed));
    }

    #[test]
    fn an_exchange_account_nothing_changes_on_is_quiet() {
        let changed = |days: i64| {
            let event = on_calendar("2", meeting("a", NOW));
            vec![Event { changed_at: Some(NOW - days * DAY), ..event }]
        };
        let quiet = |calendars: &[Calendar], stored: &[SwitchedOff], events: &[Event]| {
            accounts(calendars, stored, events, NOW)[0].quiet
        };
        assert!(quiet(&[exchange("2")], &[], &changed(15)));
        assert!(!quiet(&[exchange("2")], &[], &changed(13)));
        assert!(quiet(&[exchange("2")], &[], &[]));
        // The newest change counts, on any of its calendars.
        let mixed = [changed(300), vec![on_calendar("3", changed(1).remove(0))]].concat();
        assert!(!quiet(&[exchange("2"), exchange("3")], &[], &mixed));
        // Other accounts sync another way, and a switched-off one needs no hint.
        assert!(!quiet(&[calendar("2", "Work")], &[], &changed(15)));
        let off = switches::switch(&[exchange("2")], &[], &["2"], false);
        assert!(!quiet(&[exchange("2")], &off, &changed(15)));
    }
}

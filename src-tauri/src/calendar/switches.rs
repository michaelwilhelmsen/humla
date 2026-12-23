//! Which calendars the user has switched off. Only those are stored, so a new
//! calendar starts out on.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use super::event::Rights;

/// How a calendar gets its events.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Kind {
    Local,
    Caldav,
    Exchange,
    Subscription,
    Birthday,
    #[serde(other)]
    Other,
}

/// A calendar in the user's Calendar app.
#[derive(Clone)]
#[cfg_attr(test, derive(Debug))]
pub(crate) struct Calendar {
    /// macOS can give a calendar a new one when its account syncs from scratch.
    pub id: String,
    pub title: String,
    pub kind: Kind,
    /// The account's name in Calendar; two accounts can share one.
    pub account: String,
    pub account_id: String,
    pub rights: Rights,
}

impl Calendar {
    /// Whether the user's meetings can be on it. Those on a calendar they run
    /// for someone else are that person's.
    pub(crate) fn can_have_meetings(&self) -> bool {
        self.kind != Kind::Birthday && self.rights != Rights::Managed
    }
}

/// A switched-off calendar as it is stored, with what recognises it once its
/// id is gone.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(Debug))]
pub(crate) struct SwitchedOff {
    id: String,
    title: String,
    kind: Kind,
    account: String,
    /// The ids of calendars that look just like it and were on when last seen.
    #[serde(default)]
    namesakes: BTreeSet<String>,
}

impl SwitchedOff {
    /// By id, and by what it looks like only while no calendar has the id.
    fn covers(&self, calendar: &Calendar, calendars: &[Calendar]) -> bool {
        if calendars.iter().any(|c| c.id == self.id) {
            return calendar.id == self.id;
        }
        self.looks_like(calendar) && !self.namesakes.contains(&calendar.id)
    }

    fn looks_like(&self, calendar: &Calendar) -> bool {
        (&self.title, &self.kind, &self.account) == (&calendar.title, &calendar.kind, &calendar.account)
    }
}

fn is_off(calendar: &Calendar, calendars: &[Calendar], stored: &[SwitchedOff]) -> bool {
    stored.iter().any(|off| off.covers(calendar, calendars))
}

/// Whether the user's meetings on `calendar` are listed.
pub(crate) fn is_on(calendar: &Calendar, calendars: &[Calendar], stored: &[SwitchedOff]) -> bool {
    calendar.can_have_meetings() && !is_off(calendar, calendars, stored)
}

/// The calendars that are on.
pub(crate) fn on(calendars: &[Calendar], stored: &[SwitchedOff]) -> Vec<Calendar> {
    calendars.iter().filter(|c| is_on(c, calendars, stored)).cloned().collect()
}

/// What to store once the calendars in `ids` are switched on or off.
pub(crate) fn switch(
    calendars: &[Calendar],
    stored: &[SwitchedOff],
    ids: &[impl AsRef<str>],
    on: bool,
) -> Vec<SwitchedOff> {
    entries(calendars, stored, |c| {
        if ids.iter().any(|id| id.as_ref() == c.id) { !on } else { is_off(c, calendars, stored) }
    })
}

/// What to store with the calendars as they are now. One that is renamed is
/// known by its id, and one with a new id by its name, so each change is stored
/// before the next.
pub(crate) fn refreshed(calendars: &[Calendar], stored: &[SwitchedOff]) -> Vec<SwitchedOff> {
    entries(calendars, stored, |c| is_off(c, calendars, stored))
}

/// A calendar missing just now keeps its entry: accounts drop out for a while
/// and come back. One with a new id takes over a single entry, so another that
/// looks the same keeps its own.
fn entries(
    calendars: &[Calendar],
    stored: &[SwitchedOff],
    is_off: impl Fn(&Calendar) -> bool,
) -> Vec<SwitchedOff> {
    let mut entries = stored.to_vec();
    for calendar in calendars {
        let own = entries.iter().position(|e| e.id == calendar.id);
        let entry = own.or_else(|| entries.iter().position(|e| e.covers(calendar, calendars)));
        let namesakes = entry.map(|at| entries.remove(at).namesakes).unwrap_or_default();
        if is_off(calendar) {
            let Calendar { id, title, kind, account, .. } = calendar.clone();
            entries.push(SwitchedOff { id, title, kind, account, namesakes });
        }
    }
    for entry in &mut entries {
        for calendar in calendars {
            if is_off(calendar) {
                entry.namesakes.remove(&calendar.id);
            } else if entry.looks_like(calendar) {
                entry.namesakes.insert(calendar.id.clone());
            }
        }
    }
    entries.sort_by(|a, b| a.id.cmp(&b.id));
    entries
}

#[cfg(test)]
pub(crate) mod fixture {
    use super::*;

    pub(crate) fn calendar(id: &str, title: &str) -> Calendar {
        Calendar {
            id: id.to_owned(),
            title: title.to_owned(),
            kind: Kind::Caldav,
            account: "Google".to_owned(),
            account_id: "google-1".to_owned(),
            rights: Rights::Own,
        }
    }

    pub(crate) fn exchange(id: &str) -> Calendar {
        Calendar {
            kind: Kind::Exchange,
            account: "Exchange".to_owned(),
            account_id: "exchange-1".to_owned(),
            ..calendar(id, "Calendar")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::fixture::calendar;
    use super::*;

    fn ids(calendars: &[Calendar]) -> Vec<&str> {
        calendars.iter().map(|c| c.id.as_str()).collect()
    }

    #[test]
    fn calendars_are_on_until_switched_off_and_can_be_switched_back_on() {
        let calendars = [calendar("1", "Work"), calendar("2", "Family")];
        assert_eq!(ids(&on(&calendars, &[])), ["1", "2"]);
        let stored = switch(&calendars, &[], &["2"], false);
        assert_eq!(ids(&on(&calendars, &stored)), ["1"]);
        let stored = switch(&calendars, &stored, &["2"], true);
        assert_eq!(ids(&on(&calendars, &stored)), ["1", "2"]);
    }

    #[test]
    fn several_can_be_switched_at_once() {
        let calendars = [calendar("1", "Work"), calendar("2", "Family"), calendar("3", "Team")];
        let stored = switch(&calendars, &[], &["1", "3"], false);
        assert_eq!(ids(&on(&calendars, &stored)), ["2"]);
        let stored = switch(&calendars, &stored, &["1", "2", "3"], true);
        assert_eq!(ids(&on(&calendars, &stored)), ["1", "2", "3"]);
    }

    #[test]
    fn a_switched_off_calendar_stays_off_when_renamed_or_given_a_new_id() {
        let calendars = [calendar("1", "Work"), calendar("2", "Family")];
        let stored = switch(&calendars, &[], &["2"], false);
        let renamed = [calendar("1", "Work"), calendar("2", "Home")];
        assert_eq!(ids(&on(&renamed, &stored)), ["1"]);
        let synced_again = [calendar("8", "Work"), calendar("9", "Family")];
        assert_eq!(ids(&on(&synced_again, &stored)), ["8"]);
        // And it can still be switched back on.
        let stored = switch(&synced_again, &stored, &["9"], true);
        assert_eq!(ids(&on(&synced_again, &stored)), ["8", "9"]);
    }

    #[test]
    fn a_switched_off_calendar_stays_off_when_renamed_and_then_given_a_new_id() {
        let stored = switch(&[calendar("2", "Family")], &[], &["2"], false);
        let renamed = [calendar("2", "Home")];
        let synced_again = [calendar("9", "Home")];
        let renamed_again = [calendar("9", "House")];
        let mut now = stored;
        for calendars in [&renamed, &synced_again, &renamed_again] {
            now = refreshed(calendars, &now);
            assert!(on(calendars, &now).is_empty(), "{calendars:?}");
        }
    }

    #[test]
    fn nothing_new_means_nothing_to_store() {
        let mut calendars = [calendar("2", "Calendar"), calendar("1", "Calendar"), calendar("3", "Work")];
        let stored = switch(&calendars, &[], &["1"], false);
        let stored = switch(&calendars, &stored, &["3"], false);
        assert_eq!(refreshed(&calendars, &stored), stored);
        // macOS lists them in no particular order, and any one can be missing.
        calendars.reverse();
        assert_eq!(refreshed(&calendars, &stored), stored);
        for missing in &calendars {
            let left: Vec<Calendar> = calendars.iter().filter(|c| c.id != missing.id).cloned().collect();
            assert_eq!(refreshed(&left, &stored), stored, "without {}", missing.id);
        }
    }

    #[test]
    fn birthdays_and_calendars_run_for_someone_else_are_never_on() {
        let calendars = [
            Calendar { kind: Kind::Birthday, ..calendar("1", "Birthdays") },
            Calendar { rights: Rights::Managed, ..calendar("2", "Hege") },
        ];
        assert!(on(&calendars, &[]).is_empty());
        // The user hasn't switched them off, so they aren't stored either.
        assert!(refreshed(&calendars, &[]).is_empty());
    }

    #[test]
    fn a_namesake_stays_on() {
        let calendars = [calendar("1", "Calendar"), calendar("2", "Calendar")];
        let stored = switch(&calendars, &[], &["1"], false);
        assert_eq!(ids(&on(&calendars, &stored)), ["2"]);
        // The same name in another account is another calendar, found by id or not.
        let other = Calendar { account: "iCloud".to_owned(), ..calendar("3", "Calendar") };
        assert_eq!(ids(&on(&[other], &stored)), ["3"]);
    }

    #[test]
    fn a_namesake_stays_on_while_the_switched_off_one_is_away() {
        let both = [calendar("1", "Calendar"), calendar("2", "Calendar"), calendar("3", "Work")];
        let stored = switch(&both, &[], &["1"], false);
        let without = &both[1..];
        assert_eq!(ids(&on(without, &stored)), ["2", "3"]);
        // Another switch while it is away changes neither.
        let stored = switch(without, &stored, &["3"], false);
        assert_eq!(ids(&on(&both, &stored)), ["2"]);
    }

    /// Two that look the same, both off, and what is stored of them when `first`
    /// was switched off before the other.
    fn namesakes_off(first: &str) -> ([Calendar; 2], Vec<SwitchedOff>) {
        let both = [calendar("1", "Calendar"), calendar("2", "Calendar")];
        let second = if first == "1" { "2" } else { "1" };
        let stored = switch(&both, &[], &[first], false);
        let stored = switch(&both, &stored, &[second], false);
        assert!(on(&both, &stored).is_empty());
        (both, stored)
    }

    #[test]
    fn a_calendar_that_is_away_is_still_off_though_a_namesake_is_off_too() {
        for left in ["1", "2"] {
            let (both, stored) = namesakes_off("1");
            let without = [calendar(left, "Calendar")];
            let stored = refreshed(&without, &stored);
            assert!(on(&both, &stored).is_empty(), "only {left} was there");
            // The one that is there can be switched on, and that is all it does.
            let stored = switch(&without, &stored, &[left], true);
            assert_eq!(ids(&on(&without, &stored)), [left]);
            assert_eq!(ids(&on(&both, &stored)), [left]);
        }
    }

    #[test]
    fn namesakes_that_are_off_can_get_new_ids_one_at_a_time() {
        for first in ["1", "2"] {
            let (_, stored) = namesakes_off(first);
            let one = [calendar("8", "Calendar")];
            let stored = refreshed(&one, &stored);
            assert!(on(&one, &stored).is_empty());
            // Nothing says which of them it is, so the other can be either, or new too.
            for other in ["1", "2", "9"] {
                let both = [calendar("8", "Calendar"), calendar(other, "Calendar")];
                assert!(on(&both, &stored).is_empty(), "{first} went first, {other} came back");
            }
        }
    }

    #[test]
    fn a_calendar_that_is_away_is_still_off_when_it_comes_back() {
        let both = [calendar("1", "Work"), calendar("2", "Family")];
        let stored = switch(&both, &[], &["2"], false);
        let without = [calendar("1", "Work")];
        let stored = switch(&without, &stored, &["1"], false);
        let stored = switch(&without, &stored, &["1"], true);
        assert_eq!(ids(&on(&both, &stored)), ["1"]);
    }
}

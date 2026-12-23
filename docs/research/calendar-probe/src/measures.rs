//! Counts per account type for what #298's rule and keys rely on: whether
//! the calendar names the user, whether the organizer is among the
//! attendees, and how stable the series and occurrence keys look. Counts
//! only; the summary prints them.

use std::collections::BTreeMap;

use crate::model::{Event, OrganizerSeen, Scan};

/// Events with other people: does the calendar name the user?
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Naming {
    pub as_attendee: usize,
    pub only_as_organizer: usize,
    pub neither: usize,
}

/// Events with an organizer: is the organizer among the attendees?
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Organizers {
    pub with_organizer: usize,
    pub missing: usize,
    /// Missing, and the organizer is the user.
    pub missing_mine: usize,
}

/// Occurrences of recurring or moved events, grouped by title and calendar
/// into what looks like one series. Pairs are `[ordinary, detached]`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Series {
    pub series: usize,
    pub occurrences: usize,
    pub detached: usize,
    /// External identifiers containing `/RID=`.
    pub rid: [usize; 2],
    /// External identifiers unlike the series' usual one.
    pub differs: [usize; 2],
    pub no_id: usize,
}

/// Non-recurring events: what `occurrenceDate` holds.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Occurrences {
    pub nil: usize,
    pub same_as_start: usize,
    pub other: usize,
}

/// G events, and how many of them P drops.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Dropped {
    pub g: usize,
    pub not_p: usize,
}

/// The events `keep` accepts, by account type.
fn by_type(scan: &Scan, keep: impl Fn(&Event) -> bool) -> BTreeMap<String, Vec<&Event>> {
    let mut map: BTreeMap<String, Vec<&Event>> = BTreeMap::new();
    for event in scan.events.iter().filter(|e| keep(e)) {
        map.entry(scan.account_type(event.calendar))
            .or_default()
            .push(event);
    }
    map
}

pub fn naming(scan: &Scan) -> BTreeMap<String, Naming> {
    by_type(scan, Event::has_company)
        .into_iter()
        .map(|(kind, events)| {
            let mut n = Naming::default();
            for e in events {
                if e.me_attendee {
                    n.as_attendee += 1;
                } else if e.me_organizer {
                    n.only_as_organizer += 1;
                } else {
                    n.neither += 1;
                }
            }
            (kind, n)
        })
        .collect()
}

pub fn organizers(scan: &Scan) -> BTreeMap<String, Organizers> {
    by_type(scan, |e| e.organizer != OrganizerSeen::NoOrganizer)
        .into_iter()
        .map(|(kind, events)| {
            let mut o = Organizers::default();
            for e in events {
                o.with_organizer += 1;
                if e.organizer == OrganizerSeen::Missing {
                    o.missing += 1;
                    o.missing_mine += usize::from(e.me_organizer);
                }
            }
            (kind, o)
        })
        .collect()
}

/// The commonest identifier among a series' ordinary occurrences, else among
/// all of them; a tie goes to the smallest.
fn usual_id(members: &[&Event]) -> Option<String> {
    let commonest = |ordinary_only: bool| {
        let mut counts: BTreeMap<&str, usize> = BTreeMap::new();
        for e in members.iter().filter(|e| !ordinary_only || !e.detached) {
            if let Some(id) = &e.external_id {
                *counts.entry(id.as_str()).or_default() += 1;
            }
        }
        counts
            .into_iter()
            .max_by(|a, b| a.1.cmp(&b.1).then(b.0.cmp(a.0)))
            .map(|(id, _)| id.to_string())
    };
    commonest(true).or_else(|| commonest(false))
}

pub fn series(scan: &Scan) -> BTreeMap<String, Series> {
    by_type(scan, |e| e.recurring || e.detached)
        .into_iter()
        .map(|(kind, events)| {
            let mut groups: BTreeMap<(Option<usize>, &str), Vec<&Event>> = BTreeMap::new();
            for e in events {
                groups
                    .entry((e.calendar, e.title.as_str()))
                    .or_default()
                    .push(e);
            }
            let mut s = Series::default();
            for members in groups.values() {
                s.series += 1;
                let usual = usual_id(members);
                for e in members {
                    let d = usize::from(e.detached);
                    s.occurrences += 1;
                    s.detached += d;
                    match &e.external_id {
                        None => s.no_id += 1,
                        Some(id) => {
                            s.rid[d] += usize::from(id.contains("/RID="));
                            s.differs[d] += usize::from(usual.as_deref() != Some(id.as_str()));
                        }
                    }
                }
            }
            (kind, s)
        })
        .collect()
}

pub fn occurrences(scan: &Scan) -> BTreeMap<String, Occurrences> {
    by_type(scan, |e| !e.recurring && !e.detached)
        .into_iter()
        .map(|(kind, events)| {
            let mut o = Occurrences::default();
            for e in events {
                match e.occurrence {
                    None => o.nil += 1,
                    Some(t) if t == e.start => o.same_as_start += 1,
                    Some(_) => o.other += 1,
                }
            }
            (kind, o)
        })
        .collect()
}

pub fn dropped(scan: &Scan) -> BTreeMap<String, Dropped> {
    by_type(scan, Event::g)
        .into_iter()
        .map(|(kind, events)| {
            let not_p = events.iter().filter(|e| !e.p()).count();
            (
                kind,
                Dropped {
                    g: events.len(),
                    not_p,
                },
            )
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::fixture;

    const GOOGLE: &str = "caldav · google";
    const EXCHANGE: &str = "exchange · exchange";

    #[test]
    fn naming_and_organizers() {
        let scan = fixture::scan();
        let naming = naming(&scan);
        assert_eq!(
            naming[GOOGLE],
            Naming {
                as_attendee: 4,
                only_as_organizer: 1,
                neither: 1
            }
        );
        // The meeting's copy on the shared calendar doesn't name the user.
        assert_eq!(
            naming[EXCHANGE],
            Naming {
                as_attendee: 1,
                only_as_organizer: 0,
                neither: 1
            }
        );
        let organizers = organizers(&scan);
        // The hold has no organizer; the call and the user's board meeting
        // left theirs out.
        assert_eq!(
            organizers[GOOGLE],
            Organizers {
                with_organizer: 6,
                missing: 2,
                missing_mine: 1
            }
        );
        assert_eq!(organizers[EXCHANGE].missing, 0);
    }

    #[test]
    fn the_series_key() {
        // The moved occurrence, back on the calendar its series is on.
        let mut scan = fixture::scan();
        scan.events[3].calendar = Some(0);
        let series = series(&scan);
        assert_eq!(
            series[GOOGLE],
            Series {
                series: 1,
                occurrences: 3,
                detached: 1,
                rid: [0, 1],
                differs: [0, 1],
                no_id: 0
            }
        );
        assert!(!series.contains_key(EXCHANGE));

        // Two ordinary occurrences that disagree: the smaller id is usual.
        let mut scan = fixture::scan();
        scan.events[3].calendar = Some(0);
        scan.events[5].external_id = Some("series-0@google.com".to_string());
        scan.events[3].external_id = None;
        let series = super::series(&scan);
        assert_eq!(series[GOOGLE].differs, [1, 0]);
        assert_eq!(series[GOOGLE].no_id, 1);
    }

    #[test]
    fn the_occurrence_key_and_what_p_drops() {
        let scan = fixture::scan();
        let occurrences = occurrences(&scan);
        // call, room, hold (nil), all-day (an hour off).
        assert_eq!(
            occurrences[GOOGLE],
            Occurrences {
                nil: 1,
                same_as_start: 2,
                other: 1
            }
        );
        assert_eq!(occurrences[EXCHANGE].same_as_start, 2);
        let dropped = dropped(&scan);
        assert_eq!(dropped[GOOGLE], Dropped { g: 4, not_p: 1 });
        // The meeting on two calendars is one prompt.
        assert_eq!(dropped[EXCHANGE], Dropped { g: 1, not_p: 0 });
    }
}

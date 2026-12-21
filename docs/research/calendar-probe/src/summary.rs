//! `summary.txt`: counts only, safe to paste into #289. No titles, names,
//! addresses, calendar names or account names: accounts are "exchange 1",
//! calendars "calendar 3".

use std::collections::{BTreeMap, HashMap};
use std::fmt::Write as _;

use crate::calendar_ids::IdCheck;
use crate::measures;
use crate::model::{local_day, local_time, Answer, Scan};

fn per_week(count: usize, weeks: f64) -> String {
    if weeks <= 0.0 {
        return "-".to_string();
    }
    format!("{:.1}", count as f64 / weeks)
}

fn joined(parts: impl IntoIterator<Item = String>) -> String {
    let parts: Vec<String> = parts.into_iter().collect();
    if parts.is_empty() {
        "none".to_string()
    } else {
        parts.join(" · ")
    }
}

fn answers(scan: &Scan, only_g: bool) -> String {
    let mut counts: HashMap<Answer, usize> = HashMap::new();
    for event in scan.events.iter().filter(|e| !only_g || e.g()) {
        *counts.entry(event.answer).or_default() += 1;
    }
    joined(
        Answer::ALL
            .iter()
            .filter_map(|a| counts.get(a).map(|n| format!("{} {n}", a.name()))),
    )
}

pub fn render(scan: &Scan) -> String {
    let mut s = String::new();
    let events = &scan.events;
    let weeks = scan.weeks();
    let days_ago = |secs: i64| (scan.now - secs).div_euclid(86_400);

    let _ = writeln!(
        s,
        "Humla calendar probe: summary for #289 (counts only, safe to paste)"
    );
    let _ = writeln!(
        s,
        "Run {} on macOS {}; calendar access: {}",
        local_time(scan.now),
        scan.os,
        scan.access
    );
    let _ = writeln!(
        s,
        "Window: the last {} days ({:.1} weeks). Query: {:.3} s for the window, {:.3} s for the 8 weeks around now. Asked for a sync first: {}",
        scan.days,
        weeks,
        scan.query_secs,
        scan.around_secs,
        if scan.refreshed { "yes" } else { "no" }
    );

    let _ = writeln!(s, "\nAccounts (events from 4 weeks back to 4 weeks ahead)");
    if scan.accounts.is_empty() {
        let _ = writeln!(s, "  none");
    }
    for account in &scan.accounts {
        let newest = |secs: Option<i64>| {
            secs.map_or_else(
                || "none".to_string(),
                |t| format!("{} ({} days ago)", local_day(t), days_ago(t)),
            )
        };
        let _ = writeln!(
            s,
            "  {} ({}{}): {} calendar{}, {} event{}, newest change {}, newest created {}",
            account.label,
            account.provider,
            if account.delegate { ", delegate" } else { "" },
            account.calendars,
            if account.calendars == 1 { "" } else { "s" },
            account.events_around,
            if account.events_around == 1 { "" } else { "s" },
            newest(account.newest_change),
            newest(account.newest_created),
        );
    }
    let _ = writeln!(
        s,
        "  A newest change weeks old on an account where you know meetings moved means it stopped syncing (#287: Exchange Web Services)."
    );

    let _ = writeln!(s, "\nCalendars (events in the window / with any attendees)");
    let mut per_calendar: BTreeMap<Option<usize>, (usize, usize)> = BTreeMap::new();
    for event in events {
        let entry = per_calendar.entry(event.calendar).or_default();
        entry.0 += 1;
        entry.1 += usize::from(event.attendees > 0);
    }
    for (index, calendar) in scan.calendars.iter().enumerate() {
        let (count, with_attendees) = per_calendar.get(&Some(index)).copied().unwrap_or_default();
        let mut flags = vec![calendar.kind.to_string()];
        if calendar.read_only {
            flags.push("read-only".to_string());
        }
        if calendar.subscribed {
            flags.push("subscribed".to_string());
        }
        let _ = writeln!(
            s,
            "  {}, {}, {}: {count} / {with_attendees}",
            scan.calendar_label(Some(index)),
            scan.account_label(Some(index)),
            flags.join(", "),
        );
    }

    match &scan.ids {
        IdCheck::NotChecked => {}
        IdCheck::First => {
            let _ = writeln!(
                s,
                "  Calendar ids: first scan, nothing to compare. Scan again, once after quitting and reopening Calendar, to see whether they hold."
            );
        }
        IdCheck::Unreadable(why) => {
            let _ = writeln!(s, "  Calendar ids: couldn't read the last calendars.json ({why}); compared with nothing.");
        }
        IdCheck::Compared(d) => {
            let mut line = format!(
                "  Calendar ids since the scan of {}: {} unchanged · {} new · {} gone",
                d.previous_at
                    .map_or_else(|| "unknown time".to_string(), local_time),
                d.unchanged,
                d.new,
                d.gone,
            );
            if d.new > 0 || d.gone > 0 {
                let _ = write!(
                    line,
                    " · {} of the new {} a gone calendar's title and account type (the same calendar under a new id)",
                    d.reidentified,
                    if d.reidentified == 1 { "has" } else { "have" }
                );
            }
            if d.retitled > 0 {
                let _ = write!(line, " · {} renamed, same id", d.retitled);
            }
            let _ = writeln!(s, "{line}");
        }
    }

    let count = |f: &dyn Fn(&crate::model::Event) -> bool| events.iter().filter(|e| f(e)).count();
    let _ = writeln!(s, "\nEvents in the window: {}", events.len());
    let mut availability: BTreeMap<&str, usize> = BTreeMap::new();
    for event in events {
        *availability.entry(event.availability).or_default() += 1;
    }
    let _ = writeln!(
        s,
        "  all-day {} · cancelled {} · availability: {}",
        count(&|e| e.all_day),
        count(&|e| e.cancelled),
        joined(availability.iter().map(|(k, n)| format!("{k} {n}"))),
    );
    let _ = writeln!(
        s,
        "  with other people {} · with a room {} · with a resource {} · with a location {} (geocoded {})",
        count(&|e| e.has_company()),
        count(&|e| e.rooms > 0),
        count(&|e| e.resources > 0),
        count(&|e| e.location),
        count(&|e| e.geocoded),
    );
    let _ = writeln!(
        s,
        "  recurring {} · moved or edited occurrences {}",
        count(&|e| e.recurring),
        count(&|e| e.detached),
    );
    let _ = writeln!(s, "  your answer: {}", answers(scan, false));
    let twice = count(&|e| e.copies >= 2);
    let _ = writeln!(
        s,
        "  rows whose occurrence appears more than once: {twice} (the rules count each occurrence once)"
    );

    let _ = writeln!(s, "\nCall links (events per service; where found)");
    let mut services: BTreeMap<&str, (usize, BTreeMap<String, usize>)> = BTreeMap::new();
    for event in events {
        let mut seen = Vec::new();
        for hit in &event.hits {
            let entry = services.entry(hit.service).or_default();
            if !seen.contains(&hit.service) {
                seen.push(hit.service);
                entry.0 += 1;
            }
            *entry.1.entry(hit.place()).or_default() += 1;
        }
    }
    if services.is_empty() {
        let _ = writeln!(s, "  none recognised");
    }
    for (service, (n, places)) in &services {
        let _ = writeln!(
            s,
            "  {service} {n}: {}",
            places
                .iter()
                .map(|(place, k)| format!("{place} {k}"))
                .collect::<Vec<_>>()
                .join(", ")
        );
    }
    let with_link = count(&|e| !e.hits.is_empty());
    let _ = writeln!(
        s,
        "  any call {with_link} · none recognised {}",
        events.len() - with_link
    );

    let plural = |n: usize, one: &'static str, many: &'static str| if n == 1 { one } else { many };
    let _ = writeln!(
        s,
        "\nDoes the calendar name you? Events with other people, by account type (isCurrentUser). The ones that don't are listed in not-on-invitation.csv, which stays on this Mac"
    );
    let naming = measures::naming(scan);
    if naming.is_empty() {
        let _ = writeln!(s, "  no events with other people");
    }
    for (kind, n) in &naming {
        let named = n.as_attendee + n.only_as_organizer;
        let _ = writeln!(
            s,
            "  {kind}: {named} {} you ({} as an attendee, {} only as the organizer) · {} {}",
            plural(named, "names", "name"),
            n.as_attendee,
            n.only_as_organizer,
            n.neither,
            plural(n.neither, "doesn't", "don't"),
        );
    }

    let _ = writeln!(
        s,
        "\nOrganizer left out of the attendees (then counted as another person, unless it's you)"
    );
    let organizers = measures::organizers(scan);
    if organizers.is_empty() {
        let _ = writeln!(s, "  no events with an organizer");
    }
    for (kind, o) in &organizers {
        let _ = writeln!(
            s,
            "  {kind}: {} of {} events with an organizer ({} of them yours)",
            o.missing, o.with_organizer, o.missing_mine,
        );
    }

    let _ = writeln!(
        s,
        "\nSeries key: recurring and moved occurrences, grouped by title and calendar"
    );
    let series = measures::series(scan);
    if series.is_empty() {
        let _ = writeln!(s, "  no recurring events");
    }
    for (kind, x) in &series {
        let _ = writeln!(
            s,
            "  {kind}: {} series, {} occurrences ({} detached). Id with /RID=: {} ordinary, {} detached. Id unlike the series' usual one: {} ordinary, {} detached. No id: {}",
            x.series, x.occurrences, x.detached, x.rid[0], x.rid[1], x.differs[0], x.differs[1], x.no_id,
        );
    }

    let _ = writeln!(
        s,
        "\nOccurrence key: occurrenceDate on non-recurring events"
    );
    let occurrences = measures::occurrences(scan);
    if occurrences.is_empty() {
        let _ = writeln!(s, "  no non-recurring events");
    }
    for (kind, o) in &occurrences {
        let _ = writeln!(
            s,
            "  {kind}: nil {} · same as startDate {} · other {}",
            o.nil, o.same_as_start, o.other,
        );
    }

    let _ = writeln!(s, "\nRules before labelling (prompts; per week)");
    for (name, n) in [
        ("G  Granola's: someone else on it", count(&|e| e.g())),
        ("P  the PRD's rule (#298)", count(&|e| e.p())),
        ("L  G with no call", count(&|e| e.l())),
        ("S  L with a room or a location", count(&|e| e.s())),
    ] {
        let _ = writeln!(s, "  {name:<34} {n:>4}  {:>5}", per_week(n, weeks));
    }
    let _ = writeln!(s, "  G by your answer: {}", answers(scan, true));
    let dropped = measures::dropped(scan);
    let _ = writeln!(
        s,
        "  G but not P, by account type: {} (calendars you can't edit that don't name you, or that you manage for someone else)",
        joined(dropped.iter().map(|(kind, d)| format!("{kind} {} of {}", d.not_p, d.g))),
    );
    let _ = writeln!(
        s,
        "  H needs your labels: ./run.sh report on the labelled events.csv"
    );
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::fixture;

    #[test]
    fn nothing_private_reaches_the_summary() {
        let scan = fixture::scan();
        let text = render(&scan);
        for secret in [
            "Secret project",
            "Kari",
            "Board meeting",
            "kari@example.com",
            "Team Fjorden",
            "meet.google.com",
            "4B8E",
            "AAMk",
            "series-1",
            "@google.com",
            "RID=787",
            "Ola",
        ] {
            assert!(!text.contains(secret), "{secret} leaked:\n{text}");
        }
    }

    #[test]
    fn the_counts_add_up() {
        let text = render(&fixture::scan());
        assert!(text.contains("Events in the window: 9"), "{text}");
        assert!(
            text.contains("exchange 1 (exchange): 2 calendars, 12 events, newest change"),
            "{text}"
        );
        assert!(text.contains("(60 days ago)"), "{text}");
        assert!(
            text.contains("calendar 3, exchange 1, exchange, read-only: 1 / 1"),
            "{text}"
        );
        assert!(text.contains("meet 1: notes 1"), "{text}");
        assert!(text.contains("teams 2: location-text 2"), "{text}");
        assert!(text.contains("any call 3 · none recognised 6"), "{text}");
        assert!(
            text.contains("rows whose occurrence appears more than once: 2"),
            "{text}"
        );
        // G: plain, call, room, place, teams = 5, its shared copy not counted
        // again; L: plain, room, place = 3; S: room, place = 2.
        let tail = |start: &str| -> Vec<String> {
            let line = text
                .lines()
                .find(|l| l.trim_start().starts_with(start))
                .unwrap();
            let words: Vec<&str> = line.split_whitespace().collect();
            words[words.len() - 2..]
                .iter()
                .map(|w| w.to_string())
                .collect()
        };
        assert_eq!(tail("G  Granola"), ["5", "1.2"]);
        // P: G without the colleague's event the user can only read.
        assert_eq!(tail("P  the PRD"), ["4", "1.0"]);
        assert_eq!(tail("L  G with"), ["3", "0.8"]);
        assert_eq!(tail("S  L with"), ["2", "0.5"]);
        assert!(
            text.contains("G by your answer: accepted 3 · organizer 1 · not invited 1"),
            "{text}"
        );
        assert!(
            text.contains("your answer: accepted 4 · declined 1 · organizer 1 · not invited 2 · no attendees 1"),
            "{text}"
        );
        // Everyone but the hold has other people; the declined one names you too.
        for line in [
            "caldav · google: 5 name you (4 as an attendee, 1 only as the organizer) · 1 doesn't",
            "exchange · exchange: 1 names you (1 as an attendee, 0 only as the organizer) · 1 doesn't",
            "caldav · google: 2 of 6 events with an organizer (1 of them yours)",
            "exchange · exchange: 0 of 2 events with an organizer (0 of them yours)",
            // The moved occurrence is on another calendar here, so a series of its own.
            "caldav · google: 2 series, 3 occurrences (1 detached). Id with /RID=: 0 ordinary, 1 detached. Id unlike the series' usual one: 0 ordinary, 0 detached. No id: 0",
            "caldav · google: nil 1 · same as startDate 2 · other 1",
            "exchange · exchange: nil 0 · same as startDate 2 · other 0",
            "G but not P, by account type: caldav · google 1 of 4 · exchange · exchange 0 of 1",
            "recurring 2 · moved or edited occurrences 1",
        ] {
            assert!(text.contains(line), "missing {line:?} in:\n{text}");
        }
        assert!(!text.contains("Calendar ids"), "{text}");
    }

    #[test]
    fn calendar_ids_are_counted_not_named() {
        use crate::calendar_ids::Drift;
        let mut scan = fixture::scan();
        scan.ids = IdCheck::First;
        assert!(render(&scan).contains("Calendar ids: first scan"));
        scan.ids = IdCheck::Compared(Drift {
            previous_at: Some(fixture::NOW - 3_600),
            unchanged: 2,
            new: 1,
            gone: 1,
            reidentified: 1,
            retitled: 0,
        });
        let text = render(&scan);
        assert!(
            text.contains(
                "2 unchanged · 1 new · 1 gone · 1 of the new has a gone calendar's title"
            ),
            "{text}"
        );
        assert!(!text.contains("renamed"), "{text}");
        scan.ids = IdCheck::Compared(Drift {
            unchanged: 3,
            ..Drift::default()
        });
        let text = render(&scan);
        assert!(text.contains(": 3 unchanged · 0 new · 0 gone\n"), "{text}");
    }
}

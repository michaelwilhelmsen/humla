//! `events.csv`: one row per event, for labelling on the Mac. It holds
//! titles, so it never leaves the Mac and never enters the repository.

use std::fs;
use std::path::{Path, PathBuf};

use crate::links;
use crate::model::{local_time, Event, Scan};

pub const HEADER: [&str; 28] = [
    "start",
    "minutes",
    "all_day",
    "availability",
    "status",
    "calendar",
    "account",
    "title",
    "my_answer",
    "others",
    "rooms",
    "resources",
    "groups",
    "location",
    "geocoded",
    "link_service",
    "link_in",
    "recurring",
    "detached",
    "copies",
    "window_weeks",
    "G",
    "P",
    "L",
    "S",
    "in_person",
    "joined_on_mac",
    "wanted",
];

fn yn(value: bool) -> &'static str {
    if value {
        "y"
    } else {
        "n"
    }
}

/// `calendar 2: Work`: the label the summary uses, then the title.
fn calendar_cell(scan: &Scan, event: &Event) -> String {
    match event.calendar.and_then(|c| scan.calendars.get(c)) {
        Some(c) => format!("{}: {}", scan.calendar_label(event.calendar), c.title),
        None => scan.calendar_label(None),
    }
}

/// The CSV, rows sorted by start, label columns left empty.
pub fn render(scan: &Scan) -> Result<Vec<u8>, String> {
    let mut events: Vec<_> = scan.events.iter().collect();
    // The copy that counts, then its repeats.
    events.sort_by_key(|e| (e.start, e.repeat));
    let weeks = format_weeks(scan.weeks());
    let mut out = csv::Writer::from_writer(Vec::new());
    out.write_record(HEADER).map_err(|e| e.to_string())?;
    for event in events {
        let calendar = calendar_cell(scan, event);
        let row = [
            local_time(event.start),
            event.minutes.to_string(),
            yn(event.all_day).to_string(),
            event.availability.to_string(),
            event.status.to_string(),
            calendar,
            scan.account_label(event.calendar),
            event.title.clone(),
            event.answer.name().to_string(),
            event.others.to_string(),
            event.rooms.to_string(),
            event.resources.to_string(),
            event.groups.to_string(),
            yn(event.location).to_string(),
            yn(event.geocoded).to_string(),
            links::primary(&event.hits).unwrap_or("").to_string(),
            links::places(&event.hits),
            yn(event.recurring).to_string(),
            yn(event.detached).to_string(),
            event.copies.to_string(),
            weeks.clone(),
            yn(event.g()).to_string(),
            yn(event.p()).to_string(),
            yn(event.l()).to_string(),
            yn(event.s()).to_string(),
            String::new(),
            String::new(),
            String::new(),
        ];
        out.write_record(&row).map_err(|e| e.to_string())?;
    }
    out.into_inner().map_err(|e| e.to_string())
}

pub const NOT_ON_INVITATION_HEADER: [&str; 7] = [
    "start",
    "calendar",
    "account_type",
    "title",
    "attendees",
    "groups",
    "P",
];

/// The G events that don't name the user, and whether the PRD's rule prompts
/// for them. To check that P keeps the ones the user was invited to (an alias,
/// a second account, a group address) and drops a colleague's.
pub fn render_not_on_invitation(scan: &Scan) -> Result<Vec<u8>, String> {
    let mut events: Vec<_> = scan
        .events
        .iter()
        .filter(|e| e.g() && !e.names_me())
        .collect();
    events.sort_by_key(|e| e.start);
    let mut out = csv::Writer::from_writer(Vec::new());
    out.write_record(NOT_ON_INVITATION_HEADER)
        .map_err(|e| e.to_string())?;
    for event in events {
        out.write_record([
            local_time(event.start),
            calendar_cell(scan, event),
            scan.account_type(event.calendar),
            event.title.clone(),
            event.attendees.to_string(),
            event.groups.to_string(),
            yn(event.p()).to_string(),
        ])
        .map_err(|e| e.to_string())?;
    }
    out.into_inner().map_err(|e| e.to_string())
}

/// Writes `<out>/not-on-invitation.csv`, replacing the last scan's: it holds
/// no labels. Titles, so it stays on the Mac.
pub fn write_not_on_invitation(scan: &Scan, out: &Path) -> Result<PathBuf, String> {
    let path = out.join("not-on-invitation.csv");
    fs::write(&path, render_not_on_invitation(scan)?)
        .map_err(|e| format!("can't write {}: {e}", path.display()))?;
    Ok(path)
}

pub fn format_weeks(weeks: f64) -> String {
    if (weeks - weeks.round()).abs() < 1e-9 {
        format!("{weeks:.0}")
    } else {
        format!("{weeks:.2}")
    }
}

/// Writes `<out>/events.csv`. A labelled file from an earlier scan is moved
/// aside first, never overwritten. Returns the path written and, if one was
/// moved, where it went.
pub fn write(scan: &Scan, out: &Path) -> Result<(PathBuf, Option<PathBuf>), String> {
    let path = out.join("events.csv");
    let mut moved = None;
    if path.exists() {
        let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
        let aside = out.join(format!("events.previous-{stamp}.csv"));
        fs::rename(&path, &aside)
            .map_err(|e| format!("can't move the old events.csv aside: {e}"))?;
        moved = Some(aside);
    }
    fs::write(&path, render(scan)?).map_err(|e| format!("can't write {}: {e}", path.display()))?;
    Ok((path, moved))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::fixture;

    #[test]
    fn rows_carry_rules_and_empty_labels() {
        let text = String::from_utf8(render(&fixture::scan()).unwrap()).unwrap();
        let mut reader = csv::Reader::from_reader(text.as_bytes());
        let header: Vec<String> = reader.headers().unwrap().iter().map(String::from).collect();
        assert_eq!(header, HEADER);
        let rows: Vec<csv::StringRecord> = reader.records().map(Result::unwrap).collect();
        assert_eq!(rows.len(), 9);
        let col = |name: &str| HEADER.iter().position(|h| *h == name).unwrap();
        // Sorted by start: the oldest (ten days back) first.
        assert_eq!(&rows[0][col("link_service")], "teams");
        assert_eq!(&rows[0][col("link_in")], "location-text");
        assert_eq!(&rows[0][col("copies")], "2");
        assert_eq!(&rows[0][col("account")], "exchange 1");
        assert_eq!(&rows[0][col("calendar")], "calendar 2: Calendar");
        // Its copy on the shared calendar comes next, and no rule counts it.
        assert_eq!(&rows[1][col("calendar")], "calendar 3: Team Fjorden");
        assert_eq!((&rows[0][col("P")], &rows[1][col("P")]), ("y", "n"));
        assert_eq!((&rows[0][col("G")], &rows[1][col("G")]), ("y", "n"));
        // The newest is the plain meeting: G, P and L, not S.
        let last = rows.last().unwrap();
        assert_eq!(
            (
                &last[col("G")],
                &last[col("P")],
                &last[col("L")],
                &last[col("S")]
            ),
            ("y", "y", "y", "n")
        );
        // Six days back, on a calendar without the user on it: G, not P.
        let shared = rows
            .iter()
            .find(|r| &r[col("my_answer")] == "not invited" && &r[col("copies")] == "1")
            .unwrap();
        assert_eq!((&shared[col("G")], &shared[col("P")]), ("y", "n"));
        for row in &rows {
            assert_eq!(&row[col("window_weeks")], "4");
            for label in ["in_person", "joined_on_mac", "wanted"] {
                assert_eq!(&row[col(label)], "");
            }
        }
    }

    #[test]
    fn g_events_without_the_user_are_listed() {
        let text = String::from_utf8(render_not_on_invitation(&fixture::scan()).unwrap()).unwrap();
        let mut reader = csv::Reader::from_reader(text.as_bytes());
        let rows: Vec<csv::StringRecord> = reader.records().map(Result::unwrap).collect();
        // Only the moved occurrence on a colleague's calendar, which P drops.
        assert_eq!(rows.len(), 1, "{text}");
        assert_eq!(&rows[0][1], "calendar 4: Ola Nordmann");
        assert_eq!(&rows[0][2], "caldav · google");
        assert_eq!((&rows[0][4], &rows[0][5], &rows[0][6]), ("2", "0", "n"));
    }

    #[test]
    fn titles_with_commas_and_quotes_survive() {
        let mut scan = fixture::scan();
        scan.events.truncate(1);
        scan.events[0].title = "Budget, \"final\" round\nsecond line".to_string();
        let text = String::from_utf8(render(&scan).unwrap()).unwrap();
        let mut reader = csv::Reader::from_reader(text.as_bytes());
        let row = reader.records().next().unwrap().unwrap();
        assert_eq!(&row[7], "Budget, \"final\" round\nsecond line");
    }

    #[test]
    fn a_labelled_file_is_moved_aside() {
        let dir = std::env::temp_dir().join(format!("calendar-probe-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("events.csv"), "my labels").unwrap();
        let (path, moved) = write(&fixture::scan(), &dir).unwrap();
        let moved = moved.expect("moved aside");
        assert_eq!(fs::read_to_string(moved).unwrap(), "my labels");
        assert!(fs::read_to_string(path).unwrap().starts_with("start,"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn weeks_print_plainly() {
        assert_eq!(format_weeks(4.0), "4");
        assert_eq!(format_weeks(2.0 / 7.0 * 7.0), "2");
        assert_eq!(format_weeks(10.0 / 7.0), "1.43");
    }
}

//! `report`: reads the labelled `events.csv` and counts, per rule, what #290
//! has to price. No EventKit, and the output is counts only, safe to paste.

use std::fmt::Write as _;
use std::fs;
use std::path::Path;

use chrono::{NaiveDate, NaiveDateTime};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Label {
    Yes,
    No,
    Blank,
    /// Something we couldn't read as yes or no.
    Unreadable,
}

/// Accepts what a person types or a spreadsheet writes back.
pub fn label(raw: &str) -> Label {
    match raw.trim().to_lowercase().as_str() {
        "" => Label::Blank,
        "y" | "yes" | "1" | "true" | "x" | "ja" | "j" | "sant" => Label::Yes,
        "n" | "no" | "0" | "false" | "nei" | "usant" => Label::No,
        _ => Label::Unreadable,
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    /// 1-based line number in the file, for pointing at unlabelled rows.
    pub line: usize,
    pub start: Option<NaiveDateTime>,
    pub window_weeks: Option<f64>,
    pub g: bool,
    pub p: bool,
    pub l: bool,
    pub s: bool,
    pub in_person: Label,
    pub joined: Label,
    pub wanted: Label,
}

impl Row {
    /// **H**, #83 stayed silent: G, and no call joined from the Mac.
    pub fn h(&self) -> bool {
        self.g && self.joined != Label::Yes
    }

    fn unlabelled(&self) -> bool {
        [self.in_person, self.joined, self.wanted]
            .iter()
            .any(|l| matches!(l, Label::Blank | Label::Unreadable))
    }
}

/// Picks `,`, `;` or tab: whichever the header line has most of. Numbers
/// writes `;` where the decimal separator is a comma, as in Norwegian.
pub fn delimiter(header: &str) -> u8 {
    let count = |c: char| header.matches(c).count();
    [(b',', count(',')), (b';', count(';')), (b'\t', count('\t'))]
        .into_iter()
        .max_by_key(|&(byte, n)| (n, byte == b','))
        .map_or(b',', |(byte, _)| byte)
}

fn normalise(header: &str) -> String {
    header
        .trim()
        .trim_matches('"')
        .trim()
        .to_lowercase()
        .replace([' ', '-'], "_")
}

/// Dates as the probe writes them, and as a spreadsheet may rewrite them.
fn parse_start(raw: &str) -> Option<NaiveDateTime> {
    let raw = raw.trim();
    const DATE_TIMES: [&str; 8] = [
        "%Y-%m-%d %H:%M",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%dT%H:%M",
        "%Y-%m-%dT%H:%M:%S",
        "%d.%m.%Y %H:%M",
        "%d.%m.%Y, %H:%M",
        "%d/%m/%Y %H:%M",
        "%m/%d/%Y %H:%M",
    ];
    const DATES: [&str; 3] = ["%Y-%m-%d", "%d.%m.%Y", "%d/%m/%Y"];
    DATE_TIMES
        .iter()
        .find_map(|f| NaiveDateTime::parse_from_str(raw, f).ok())
        .or_else(|| {
            DATES
                .iter()
                .find_map(|f| NaiveDate::parse_from_str(raw, f).ok())
                .and_then(|d| d.and_hms_opt(0, 0, 0))
        })
}

pub fn read(text: &str) -> Result<Vec<Row>, String> {
    let text = text.trim_start_matches('\u{feff}');
    let header = text.lines().next().ok_or("the file is empty")?;
    let mut reader = csv::ReaderBuilder::new()
        .delimiter(delimiter(header))
        .flexible(true)
        .from_reader(text.as_bytes());
    let headers: Vec<String> = reader
        .headers()
        .map_err(|e| e.to_string())?
        .iter()
        .map(normalise)
        .collect();
    let column = |name: &str| headers.iter().position(|h| h == name);
    let need = |name: &str| {
        column(name).ok_or_else(|| {
            format!("no `{name}` column; is this the probe's events.csv, exported back to CSV?")
        })
    };
    let (g, p, l, s) = (need("g")?, need("p")?, need("l")?, need("s")?);
    let (in_person, joined, wanted) = (need("in_person")?, need("joined_on_mac")?, need("wanted")?);
    let (start, window) = (column("start"), column("window_weeks"));

    let mut rows = Vec::new();
    for (index, record) in reader.records().enumerate() {
        let record = record.map_err(|e| format!("row {}: {e}", index + 2))?;
        let cell = |i: usize| record.get(i).unwrap_or("");
        if record.iter().all(|c| c.trim().is_empty()) {
            continue;
        }
        rows.push(Row {
            line: index + 2,
            start: start.and_then(|i| parse_start(cell(i))),
            window_weeks: window.and_then(|i| cell(i).trim().replace(',', ".").parse().ok()),
            g: label(cell(g)) == Label::Yes,
            p: label(cell(p)) == Label::Yes,
            l: label(cell(l)) == Label::Yes,
            s: label(cell(s)) == Label::Yes,
            in_person: label(cell(in_person)),
            joined: label(cell(joined)),
            wanted: label(cell(wanted)),
        });
    }
    Ok(rows)
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Stats {
    pub prompts: u32,
    pub wanted: u32,
    pub wrong: u32,
    pub unlabelled: u32,
    pub in_person: u32,
    /// Prompted, and a call was joined from the Mac: #83 prompts there too.
    pub doubled: u32,
    /// Wanted, not prompted, plus in-person meetings never on the calendar.
    pub misses: u32,
}

pub fn stats(rows: &[Row], fires: impl Fn(&Row) -> bool, off_calendar: u32) -> Stats {
    let mut s = Stats::default();
    for row in rows {
        if fires(row) {
            s.prompts += 1;
            match row.wanted {
                Label::Yes => s.wanted += 1,
                Label::No => s.wrong += 1,
                Label::Blank | Label::Unreadable => s.unlabelled += 1,
            }
            s.in_person += u32::from(row.in_person == Label::Yes);
            s.doubled += u32::from(row.joined == Label::Yes);
        } else if row.wanted == Label::Yes {
            s.misses += 1;
        }
    }
    s.misses += off_calendar;
    s
}

/// The window, and where it came from: `--weeks`, the file's
/// `window_weeks` column, the dates' span, or four weeks.
pub fn window(rows: &[Row], weeks: Option<f64>) -> (f64, &'static str) {
    if let Some(w) = weeks.filter(|w| *w > 0.0) {
        return (w, "--weeks");
    }
    if let Some(w) = rows
        .iter()
        .find_map(|r| r.window_weeks)
        .filter(|w| *w > 0.0)
    {
        return (w, "the window_weeks column");
    }
    let starts: Vec<NaiveDateTime> = rows.iter().filter_map(|r| r.start).collect();
    if let (Some(first), Some(last)) = (starts.iter().min(), starts.iter().max()) {
        let days = (*last - *first).num_days() + 1;
        return (((days as f64) / 7.0).ceil().max(1.0), "the dates' span");
    }
    (4.0, "the default")
}

/// A rule's name in the table, and whether it fires on a row.
type Rule = (&'static str, fn(&Row) -> bool);

pub fn render(rows: &[Row], weeks: Option<f64>, off_calendar: u32) -> String {
    let (weeks, source) = window(rows, weeks);
    let prompted = rows.iter().filter(|r| r.g).count();
    let mut s = String::new();
    let _ = writeln!(
        s,
        "Prompt rules on {} events over {} weeks (from {source}); {prompted} had a prompt from some rule",
        rows.len(),
        crate::table::format_weeks(weeks),
    );
    let _ = writeln!(
        s,
        "{:<22}{:>8}{:>10}{:>8}{:>7}{:>12}{:>11}{:>13}{:>8}",
        "rule",
        "prompts",
        "per week",
        "wanted",
        "wrong",
        "unlabelled",
        "in person",
        "doubled #83",
        "misses"
    );
    let rules: [Rule; 5] = [
        ("G  Granola's", |r| r.g),
        ("P  the PRD's rule", |r| r.p),
        ("L  no call", |r| r.l),
        ("S  room or place", |r| r.s),
        ("H  #83 stayed silent", Row::h),
    ];
    for (name, fires) in rules {
        let st = stats(rows, fires, off_calendar);
        let _ = writeln!(
            s,
            "{name:<22}{:>8}{:>10.1}{:>8}{:>7}{:>12}{:>11}{:>13}{:>8}",
            st.prompts,
            f64::from(st.prompts) / weeks,
            st.wanted,
            st.wrong,
            st.unlabelled,
            st.in_person,
            st.doubled,
            st.misses,
        );
    }
    let in_person = rows.iter().filter(|r| r.in_person == Label::Yes).count();
    let _ = writeln!(
        s,
        "In-person meetings on the calendar: {in_person}; never on it (--off-calendar): {off_calendar}. Misses include those."
    );
    let missing: Vec<String> = rows
        .iter()
        .filter(|r| r.g && r.unlabelled())
        .map(|r| r.line.to_string())
        .collect();
    if !missing.is_empty() {
        let shown: Vec<&str> = missing.iter().take(20).map(String::as_str).collect();
        let _ = writeln!(
            s,
            "Warning: {} prompted {} a label in in_person, joined_on_mac or wanted ({} {}{}): counted as unlabelled, and H counts a blank joined_on_mac as no.",
            missing.len(),
            if missing.len() == 1 { "row lacks" } else { "rows lack" },
            if missing.len() == 1 { "line" } else { "lines" },
            shown.join(", "),
            if missing.len() > shown.len() { ", …" } else { "" },
        );
    }
    let unreadable = rows
        .iter()
        .filter(|r| [r.in_person, r.joined, r.wanted].contains(&Label::Unreadable))
        .count();
    if unreadable > 0 {
        let _ = writeln!(
            s,
            "Warning: {unreadable} {} a label that isn't y or n.",
            if unreadable == 1 {
                "row has"
            } else {
                "rows have"
            }
        );
    }
    s
}

pub fn run(file: &Path, weeks: Option<f64>, off_calendar: u32) -> Result<String, String> {
    let bytes = fs::read(file).map_err(|e| format!("can't read {}: {e}", file.display()))?;
    let text = String::from_utf8_lossy(&bytes);
    let rows = read(&text)?;
    Ok(render(&rows, weeks, off_calendar))
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEADER: &str = "start,minutes,title,window_weeks,G,P,L,S,in_person,joined_on_mac,wanted";

    fn file(rows: &[&str]) -> String {
        let mut text = String::from(HEADER);
        for row in rows {
            text.push('\n');
            text.push_str(row);
        }
        text
    }

    #[test]
    fn labels_accept_what_people_and_spreadsheets_write() {
        for yes in ["y", "Y", "yes", "1", "TRUE", "x", " ja "] {
            assert_eq!(label(yes), Label::Yes, "{yes}");
        }
        for no in ["n", "No", "0", "FALSE", "nei"] {
            assert_eq!(label(no), Label::No, "{no}");
        }
        assert_eq!(label("  "), Label::Blank);
        assert_eq!(label("maybe"), Label::Unreadable);
    }

    #[test]
    fn delimiters_are_detected() {
        assert_eq!(delimiter("a,b,c"), b',');
        assert_eq!(delimiter("a;b;c"), b';');
        assert_eq!(delimiter("a\tb\tc"), b'\t');
        assert_eq!(delimiter("single"), b',');
        let semicolons =
            "\u{feff}start;minutes;title;window_weeks;G;P;L;S;in_person;joined_on_mac;wanted\n\
                          01.12.2026 09:00;30;\"Lunch; with K\";4;y;n;y;y;ja;nei;ja";
        let rows = read(semicolons).unwrap();
        assert_eq!(rows.len(), 1);
        assert!(rows[0].g && !rows[0].p && rows[0].l && rows[0].s);
        assert_eq!(rows[0].wanted, Label::Yes);
        assert_eq!(rows[0].window_weeks, Some(4.0));
        assert!(rows[0].start.is_some());
        let tabs = "start\tG\tP\tL\tS\tin_person\tjoined_on_mac\twanted\n2026-12-01 09:00\ty\ty\tn\tn\tn\ty\tn";
        let rows = read(tabs).unwrap();
        assert_eq!(rows[0].joined, Label::Yes);
        assert!(!rows[0].h());
    }

    #[test]
    fn a_file_without_the_label_columns_is_refused() {
        let err = read("start,title\n2026-12-01 09:00,x").unwrap_err();
        assert!(err.contains("`g`"), "{err}");
    }

    #[test]
    fn report_arithmetic() {
        let text = file(&[
            // In person, wanted: G, P, L, S and H all prompt.
            "2026-12-01 09:00,60,a,4,y,y,y,y,y,n,y",
            // A call joined from the Mac, not wanted from the calendar: G and P, doubled.
            "2026-12-02 10:00,30,b,4,y,y,n,n,n,y,n",
            // A hybrid in the room without joining, wanted, on a calendar that
            // doesn't name the user: G and H, not P.
            "2026-12-03 11:00,30,c,4,y,n,n,n,y,n,y",
            // A meeting skipped: G, P, L and H prompt wrongly.
            "2026-12-04 12:00,30,d,4,y,y,y,n,n,n,n",
            // An in-person meeting no rule caught (a solo hold named after it).
            "2026-12-05 13:00,30,e,4,n,n,n,n,y,n,y",
            // A hold: no rule, unlabelled, which is fine.
            "2026-12-06 14:00,30,f,4,n,n,n,n,,,",
            // Prompted but unlabelled.
            "2026-12-07 15:00,30,g,4,y,y,y,n,,,",
            "",
        ]);
        let rows = read(&text).unwrap();
        assert_eq!(rows.len(), 7);

        let g = stats(&rows, |r| r.g, 2);
        assert_eq!(
            g,
            Stats {
                prompts: 5,
                wanted: 2,
                wrong: 2,
                unlabelled: 1,
                in_person: 2,
                doubled: 1,
                misses: 3
            }
        );
        let p = stats(&rows, |r| r.p, 0);
        assert_eq!(
            p,
            Stats {
                prompts: 4,
                wanted: 1,
                wrong: 2,
                unlabelled: 1,
                in_person: 1,
                doubled: 1,
                misses: 2
            }
        );
        let l = stats(&rows, |r| r.l, 0);
        assert_eq!(
            l,
            Stats {
                prompts: 3,
                wanted: 1,
                wrong: 1,
                unlabelled: 1,
                in_person: 1,
                doubled: 0,
                misses: 2
            }
        );
        let s = stats(&rows, |r| r.s, 0);
        assert_eq!(
            s,
            Stats {
                prompts: 1,
                wanted: 1,
                wrong: 0,
                unlabelled: 0,
                in_person: 1,
                doubled: 0,
                misses: 2
            }
        );
        let h = stats(&rows, Row::h, 0);
        assert_eq!(
            h,
            Stats {
                prompts: 4,
                wanted: 2,
                wrong: 1,
                unlabelled: 1,
                in_person: 2,
                doubled: 0,
                misses: 1
            }
        );

        let out = render(&rows, None, 2);
        assert!(out.starts_with("Prompt rules on 7 events over 4 weeks (from the window_weeks column); 5 had a prompt"), "{out}");
        let g_line = out.lines().find(|l| l.starts_with("G  ")).unwrap();
        let numbers: Vec<&str> = g_line.split_whitespace().skip(2).collect();
        assert_eq!(
            numbers,
            ["5", "1.2", "2", "2", "1", "2", "1", "3"],
            "{g_line}"
        );
        let p_line = out.lines().find(|l| l.starts_with("P  ")).unwrap();
        let numbers: Vec<&str> = p_line.split_whitespace().skip(4).collect();
        // Misses: c and e wanted it, plus the two never on the calendar.
        assert_eq!(
            numbers,
            ["4", "1.0", "1", "2", "1", "1", "1", "4"],
            "{p_line}"
        );
        assert!(
            out.contains("1 prompted row lacks a label") && out.contains("(line 8)"),
            "{out}"
        );
    }

    #[test]
    fn the_window_falls_back_in_order() {
        let rows = read(&file(&[
            "2026-12-01 09:00,30,a,,y,y,y,y,y,n,y",
            "2026-12-20 09:00,30,b,,y,y,y,y,y,n,y",
        ]))
        .unwrap();
        assert_eq!(window(&rows, Some(2.0)), (2.0, "--weeks"));
        assert_eq!(window(&rows, None), (3.0, "the dates' span"));
        let undated = read(&file(&["sometime,30,a,,y,y,y,y,y,n,y"])).unwrap();
        assert_eq!(window(&undated, None), (4.0, "the default"));
    }
}

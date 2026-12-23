//! `calendars.json`: every calendar's identifier, title and account type,
//! kept so the next scan can tell whether `calendarIdentifier` held (#298).
//! It holds titles, so like `events.csv` it stays on the Mac; the summary
//! gets counts only.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

use serde_json::{json, Value};

use crate::model::Scan;

#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub identifier: String,
    pub title: String,
    /// The account's type: `caldav`, `exchange`, `local`, ….
    pub account_type: String,
    /// The coarse provider guess: `google`, `icloud`, `microsoft`, ….
    pub provider: String,
    /// `caldav 1`; can shift between scans, so only for reading.
    pub account: String,
}

/// Whether the identifiers held since the last scan.
#[derive(Clone, Debug, PartialEq)]
pub enum IdCheck {
    /// Not looked at.
    NotChecked,
    /// No earlier `calendars.json`.
    First,
    /// The earlier file couldn't be read: why.
    Unreadable(String),
    Compared(Drift),
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Drift {
    /// When the earlier scan ran, Unix seconds.
    pub previous_at: Option<i64>,
    /// Identifiers in both scans.
    pub unchanged: usize,
    pub new: usize,
    pub gone: usize,
    /// New identifiers carrying a gone one's title and account type: the
    /// same calendar under a new identifier.
    pub reidentified: usize,
    /// Same identifier, another title.
    pub retitled: usize,
}

pub fn entries(scan: &Scan) -> Vec<Entry> {
    scan.calendars
        .iter()
        .map(|calendar| {
            let account = calendar.account.and_then(|a| scan.accounts.get(a));
            Entry {
                identifier: calendar.identifier.clone(),
                title: calendar.title.clone(),
                account_type: account.map_or("none", |a| a.kind).to_string(),
                provider: account.map_or("none", |a| a.provider).to_string(),
                account: account.map_or_else(|| "no account".to_string(), |a| a.label.clone()),
            }
        })
        .collect()
}

pub fn to_json(entries: &[Entry], scanned_at: i64) -> String {
    let calendars: Vec<Value> = entries
        .iter()
        .map(|e| {
            json!({
                "identifier": e.identifier,
                "title": e.title,
                "account_type": e.account_type,
                "provider": e.provider,
                "account": e.account,
            })
        })
        .collect();
    let doc = json!({ "scanned_at": scanned_at, "calendars": calendars });
    serde_json::to_string_pretty(&doc).unwrap_or_default() + "\n"
}

pub fn from_json(text: &str) -> Result<(Option<i64>, Vec<Entry>), String> {
    let doc: Value = serde_json::from_str(text).map_err(|e| format!("not JSON: {e}"))?;
    let list = doc
        .get("calendars")
        .and_then(Value::as_array)
        .ok_or("no `calendars` list")?;
    let text_of = |item: &Value, key: &str| {
        item.get(key)
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string()
    };
    let mut entries = Vec::with_capacity(list.len());
    for item in list {
        let identifier = text_of(item, "identifier");
        if identifier.is_empty() {
            return Err("a calendar without an identifier".into());
        }
        entries.push(Entry {
            identifier,
            title: text_of(item, "title"),
            account_type: text_of(item, "account_type"),
            provider: text_of(item, "provider"),
            account: text_of(item, "account"),
        });
    }
    Ok((doc.get("scanned_at").and_then(Value::as_i64), entries))
}

pub fn compare(previous: &[Entry], current: &[Entry]) -> Drift {
    let before: HashMap<&str, &Entry> = previous
        .iter()
        .map(|e| (e.identifier.as_str(), e))
        .collect();
    let now: HashSet<&str> = current.iter().map(|e| e.identifier.as_str()).collect();
    let mut drift = Drift::default();
    // What a calendar looks like apart from its identifier.
    let look = |e: &Entry| (e.title.clone(), e.account_type.clone(), e.provider.clone());
    let mut gone_looks: HashMap<(String, String, String), usize> = HashMap::new();
    for entry in previous
        .iter()
        .filter(|e| !now.contains(e.identifier.as_str()))
    {
        drift.gone += 1;
        *gone_looks.entry(look(entry)).or_default() += 1;
    }
    for entry in current {
        match before.get(entry.identifier.as_str()) {
            Some(old) => {
                drift.unchanged += 1;
                drift.retitled += usize::from(old.title != entry.title);
            }
            None => {
                drift.new += 1;
                if let Some(left) = gone_looks.get_mut(&look(entry)).filter(|n| **n > 0) {
                    *left -= 1;
                    drift.reidentified += 1;
                }
            }
        }
    }
    drift
}

/// Compares the calendars with `<out>/calendars.json` from the last scan,
/// then writes this scan's in its place.
pub fn check_and_write(scan: &Scan, out: &Path) -> Result<IdCheck, String> {
    let path = out.join("calendars.json");
    let current = entries(scan);
    let check = match fs::read_to_string(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => IdCheck::First,
        Err(e) => IdCheck::Unreadable(e.kind().to_string()),
        Ok(text) => match from_json(&text) {
            Ok((previous_at, previous)) => IdCheck::Compared(Drift {
                previous_at,
                ..compare(&previous, &current)
            }),
            Err(why) => IdCheck::Unreadable(why),
        },
    };
    fs::write(&path, to_json(&current, scan.now))
        .map_err(|e| format!("can't write {}: {e}", path.display()))?;
    Ok(check)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::fixture;

    fn entry(identifier: &str, title: &str) -> Entry {
        Entry {
            identifier: identifier.to_string(),
            title: title.to_string(),
            account_type: "exchange".to_string(),
            provider: "microsoft".to_string(),
            account: "exchange 1".to_string(),
        }
    }

    #[test]
    fn identifiers_are_compared() {
        let before = [
            entry("a", "Work"),
            entry("b", "Team"),
            entry("c", "Holidays"),
            entry("d", "Old"),
        ];
        let after = [
            entry("a", "Work"),
            entry("b", "Team (renamed)"),
            // The same calendar under a new identifier.
            entry("c2", "Holidays"),
            entry("e", "Brand new"),
        ];
        let drift = compare(&before, &after);
        assert_eq!(
            drift,
            Drift {
                previous_at: None,
                unchanged: 2,
                new: 2,
                gone: 2,
                reidentified: 1,
                retitled: 1
            }
        );
        assert_eq!(
            compare(&after, &after),
            Drift {
                unchanged: 4,
                ..Drift::default()
            }
        );
    }

    #[test]
    fn a_title_on_another_account_type_is_not_the_same_calendar() {
        let before = [entry("a", "Calendar")];
        let mut moved = entry("b", "Calendar");
        moved.account_type = "caldav".to_string();
        assert_eq!(compare(&before, &[moved]).reidentified, 0);
    }

    #[test]
    fn the_file_round_trips_and_is_replaced() {
        let scan = fixture::scan();
        let current = entries(&scan);
        assert_eq!(current[1].identifier, "AAMk-EXCHANGE-1");
        assert_eq!(current[1].account_type, "exchange");
        let (at, read) = from_json(&to_json(&current, 42)).unwrap();
        assert_eq!((at, read), (Some(42), current.clone()));

        let dir = std::env::temp_dir().join(format!("calendar-probe-ids-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        assert_eq!(check_and_write(&scan, &dir).unwrap(), IdCheck::First);
        let again = check_and_write(&scan, &dir).unwrap();
        assert_eq!(
            again,
            IdCheck::Compared(Drift {
                previous_at: Some(fixture::NOW),
                unchanged: 4,
                ..Drift::default()
            })
        );
        fs::write(dir.join("calendars.json"), "{ not json").unwrap();
        assert!(matches!(
            check_and_write(&scan, &dir).unwrap(),
            IdCheck::Unreadable(_)
        ));
        // The broken file was replaced with this scan's.
        assert!(matches!(
            check_and_write(&scan, &dir).unwrap(),
            IdCheck::Compared(_)
        ));
        fs::remove_dir_all(dir).unwrap();
    }
}

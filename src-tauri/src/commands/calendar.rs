//! The calendar's commands (#298): Home's Up next, Settings → Calendar, and
//! the note an event opens.

use chrono::{Local, TimeZone};
use rusqlite::Connection;
use tauri::{AppHandle, Manager, State};

use crate::calendar::{self, Access, Calendar, Settings, SwitchedOff, UpNext};
use crate::interface_language::{self, errors::ErrorText};
use crate::{db, AppState};

/// The calendars the user has switched off.
const SWITCHED_OFF: &str = "calendars_off";
/// "true" once Humla has read the calendar, so that Home says when access is
/// lost. Hiding that sets it back.
const CONNECTED: &str = "calendar_connected";

/// Stores what `change` makes of the switched-off calendars, and returns it.
fn update_switched_off(
    conn: &Connection,
    change: impl FnOnce(&[SwitchedOff]) -> Vec<SwitchedOff>,
) -> anyhow::Result<Vec<SwitchedOff>> {
    let stored: Vec<SwitchedOff> = match db::get_setting(conn, SWITCHED_OFF)? {
        Some(json) => serde_json::from_str(&json)?,
        None => Vec::new(),
    };
    let updated = change(&stored);
    if updated != stored {
        db::set_setting(conn, SWITCHED_OFF, &serde_json::to_string(&updated)?)?;
    }
    Ok(updated)
}

/// Whether Humla has been let into the calendar, now or before. Remembers it
/// when it is let in now.
fn record_access(conn: &Connection, now: bool) -> anyhow::Result<bool> {
    let before = db::get_setting(conn, CONNECTED)?.as_deref() == Some("true");
    if now && !before {
        db::set_setting(conn, CONNECTED, "true")?;
    }
    Ok(now || before)
}

/// The note an occurrence has, or a new one, and whether that wrote to it. In
/// a shared workspace a new one starts private: the event's title says who is
/// meeting about what, and nobody has chosen to share it.
fn note_for(
    conn: &Connection,
    keys: &[String],
    starts_at: i64,
    title: &str,
) -> anyhow::Result<(db::Note, bool)> {
    let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
    let workspace = super::cloud::active_workspace(conn);
    let tx = conn.unchecked_transaction()?;
    let (id, title) = match db::note_for_event(conn, keys, &workspace)? {
        Some(note) => {
            let title = (!title.is_empty() && takes_title(&note)).then_some(title);
            (note.id, title)
        }
        None => {
            let id = super::notes::create_with_defaults(conn, None)?.id;
            if !workspace.is_empty() {
                db::set_note_private(conn, &id, true)?;
            }
            (id, Some(if title.is_empty() { untitled(starts_at) } else { title }))
        }
    };
    let changed = title.is_some();
    if changed {
        db::update_note(conn, &id, &db::NotePatch { title, ..Default::default() })?;
    }
    db::link_note_to_event(conn, &id, keys, starts_at)?;
    let note = db::get_note(conn, &id)?;
    tx.commit()?;
    Ok((note, changed))
}

/// Whether the event's title may be written to the note it has already: not
/// over one the user chose, nor where teammates can see it.
fn takes_title(note: &db::Note) -> bool {
    let only_mine = note.workspace_id.is_empty() || (note.private && note.shared_with.is_empty());
    only_mine && crate::menubar::is_replaceable_title(&note.title)
}

/// The title for an event without one, which Humla may still replace.
fn untitled(starts_at: i64) -> String {
    let start = Local.timestamp_millis_opt(starts_at).single().unwrap_or_else(Local::now);
    crate::menubar::meeting_note_title(start)
}

/// `answer`, or the error to show when the calendar gave none.
fn answered<T>(app: &AppHandle, answer: Option<T>) -> Result<T, String> {
    answer.ok_or_else(|| ErrorText::CalendarNotAnswering.for_command(interface_language::for_app(app)))
}

/// The user's calendars, with what `change` makes of those switched off, or
/// the access that keeps Humla from them.
async fn calendars(
    app: &AppHandle,
    change: impl FnOnce(&[Calendar], &[SwitchedOff]) -> Vec<SwitchedOff>,
) -> Result<Result<(Vec<Calendar>, Vec<SwitchedOff>), Access>, String> {
    let calendars = match answered(app, calendar::calendars().await)? {
        Ok(calendars) => calendars,
        Err(missing) => return Ok(Err(missing)),
    };
    let state = app.state::<AppState>();
    let conn = state.db.lock();
    let stored = update_switched_off(&conn, |stored| change(&calendars, stored))
        .map_err(super::conn_command_err(&conn))?;
    Ok(Ok((calendars, stored)))
}

#[tauri::command]
pub async fn calendar_up_next(app: AppHandle) -> Result<UpNext, String> {
    let read = calendars(&app, calendar::refreshed).await?;
    let connected = {
        let state = app.state::<AppState>();
        let conn = state.db.lock();
        record_access(&conn, read.is_ok()).map_err(super::conn_command_err(&conn))?
    };
    match read {
        Ok((calendars, stored)) => {
            answered(&app, calendar::up_next(&calendars, &stored, db::now_ms()).await)
        }
        Err(missing) if connected => Ok(UpNext::Blocked { access: missing.label() }),
        Err(_) => Ok(UpNext::Off),
    }
}

#[tauri::command]
pub async fn calendar_settings(app: AppHandle) -> Result<Settings, String> {
    match calendars(&app, calendar::refreshed).await? {
        Ok((calendars, stored)) => {
            answered(&app, calendar::settings(&calendars, &stored, db::now_ms()).await)
        }
        Err(missing) => Ok(Settings::without_access(missing)),
    }
}

#[tauri::command]
pub async fn calendar_set_enabled(app: AppHandle, ids: Vec<String>, enabled: bool) -> Result<(), String> {
    let saved =
        calendars(&app, |calendars, stored| calendar::switch(calendars, stored, &ids, enabled)).await?;
    answered(&app, saved.ok())?;
    calendar::changed(&app);
    Ok(())
}

/// The note for the occurrence that goes by `keys`, made if it has none.
#[tauri::command]
pub fn calendar_open_note(
    state: State<AppState>,
    keys: Vec<String>,
    starts_at: i64,
    title: String,
) -> Result<db::Note, String> {
    let (note, changed) = {
        let conn = state.db.lock();
        note_for(&conn, &keys, starts_at, &title).map_err(super::conn_command_err(&conn))?
    }; // drop the db guard before pinging sync (see the SyncObserver contract)
    if changed {
        state.sync.note_upserted(&note.id);
    }
    Ok(note)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Noon UTC on 12 July 2027, so it is that day in most time zones.
    const START: i64 = 1_815_393_600_000;

    fn conn() -> (tempfile::TempDir, Connection) {
        let dir = tempfile::tempdir().unwrap();
        let conn = db::open(&dir.path().join("t.sqlite")).unwrap();
        (dir, conn)
    }

    fn open(conn: &Connection, keys: &[&str], title: &str) -> (db::Note, bool) {
        let keys: Vec<String> = keys.iter().map(|k| k.to_string()).collect();
        note_for(conn, &keys, START, title).unwrap()
    }

    #[test]
    fn an_event_opens_the_same_note_every_time() {
        let (_dir, conn) = conn();
        let (note, created) = open(&conn, &["invitation", "copy"], "Weekly sync");
        assert!(created);
        assert_eq!(note.title, "Weekly sync");

        // The user renames both, and only the copy is left in the calendar.
        let mine = db::NotePatch { title: Some("Sync with Kari".into()), ..Default::default() };
        db::update_note(&conn, &note.id, &mine).unwrap();
        let (again, created) = open(&conn, &["copy"], "Weekly sync (new)");
        assert!(!created);
        assert_eq!((&again.id, again.title.as_str()), (&note.id, "Sync with Kari"));

        let (other, created) = open(&conn, &["next week"], "Weekly sync");
        assert!(created);
        assert_ne!(other.id, again.id);
    }

    #[test]
    fn a_new_note_gets_the_users_defaults() {
        let (_dir, conn) = conn();
        db::set_setting(&conn, "language", "nb").unwrap();
        db::set_setting(&conn, "default_summary_preset", "one_on_one").unwrap();
        let (note, _) = open(&conn, &["a"], "Weekly sync");
        assert_eq!((note.language.as_str(), note.summary_preset.as_str()), ("nb", "one_on_one"));
    }

    #[test]
    fn a_title_is_one_line_and_a_missing_one_can_still_be_replaced() {
        let (_dir, conn) = conn();
        assert_eq!(open(&conn, &["a"], " Weekly\n  sync ").0.title, "Weekly sync");
        let untitled = open(&conn, &["b"], "  ").0.title;
        assert!(untitled.starts_with("Meeting 12 Jul "), "{untitled}");
        assert!(crate::menubar::is_replaceable_title(&untitled));
    }

    #[test]
    fn a_title_the_event_gets_later_reaches_the_note_until_the_note_has_one() {
        let (_dir, conn) = conn();
        open(&conn, &["a"], "");
        let (note, changed) = open(&conn, &["a"], "Weekly sync");
        assert_eq!((note.title.as_str(), changed), ("Weekly sync", true));
        let (note, changed) = open(&conn, &["a"], "Weekly sync (moved)");
        assert_eq!((note.title.as_str(), changed), ("Weekly sync", false));
    }

    #[test]
    fn a_title_never_reaches_a_note_teammates_can_see() {
        let (_dir, conn) = conn();
        db::set_setting(&conn, "cloud_workspace_id", "w1").unwrap();
        let shared = open(&conn, &["shared"], "").0;
        db::set_note_private(&conn, &shared.id, false).unwrap();
        let with_kari = open(&conn, &["with Kari"], "").0;
        db::set_note_shared_with(&conn, &with_kari.id, &["kari".to_string()]).unwrap();
        for (key, before) in [("shared", shared), ("with Kari", with_kari)] {
            let (note, changed) = open(&conn, &[key], "Salary review");
            assert_eq!((note.title, changed), (before.title, false), "{key}");
        }

        open(&conn, &["mine"], "");
        assert_eq!(open(&conn, &["mine"], "Salary review").0.title, "Salary review");
    }

    #[test]
    fn an_event_that_still_has_no_title_leaves_the_note_alone() {
        let (_dir, conn) = conn();
        let first = open(&conn, &["a"], "").0;
        let keys = ["a".to_string()];
        // Moved to another time, which the stamp in the title would follow.
        let (again, changed) = note_for(&conn, &keys, START + 3 * 60 * 60 * 1000, " ").unwrap();
        assert_eq!((again.title, changed), (first.title, false));
    }

    #[test]
    fn switched_off_calendars_are_stored_only_when_they_change() {
        let (_dir, conn) = conn();
        assert!(update_switched_off(&conn, |stored| stored.to_vec()).unwrap().is_empty());
        assert_eq!(db::get_setting(&conn, "calendars_off").unwrap(), None);

        let off = r#"[{"id":"1","title":"Family","kind":"caldav","account":"Google"}]"#;
        db::set_setting(&conn, "calendars_off", off).unwrap();
        assert_eq!(update_switched_off(&conn, |stored| stored.to_vec()).unwrap().len(), 1);
        assert_eq!(db::get_setting(&conn, "calendars_off").unwrap().as_deref(), Some(off));

        update_switched_off(&conn, |_| Vec::new()).unwrap();
        assert_eq!(db::get_setting(&conn, "calendars_off").unwrap().as_deref(), Some("[]"));
    }

    #[test]
    fn in_a_shared_workspace_it_starts_private_whatever_the_user_chose_last() {
        let (_dir, conn) = conn();
        assert!(!open(&conn, &["personal"], "Dentist").0.private);

        db::set_setting(&conn, "cloud_workspace_id", "w1").unwrap();
        let shared_by_default = !crate::commands::notes::default_private(&conn, "w1");
        assert!(shared_by_default);
        let (note, _) = open(&conn, &["a"], "Salary review");
        assert_eq!((note.workspace_id.as_str(), note.private), ("w1", true));
        assert!(!crate::commands::notes::default_private(&conn, "w1"), "the default is the user's");
    }

    #[test]
    fn a_note_that_cant_be_tied_to_its_event_is_not_left_behind() {
        let (_dir, conn) = conn();
        conn.execute_batch(
            "CREATE TRIGGER refuse BEFORE INSERT ON note_events
             BEGIN SELECT RAISE(ABORT, 'refused'); END;",
        )
        .unwrap();
        assert!(note_for(&conn, &["a".to_string()], START, "Weekly sync").is_err());
        assert!(db::list_notes(&conn, "").unwrap().is_empty());
    }

    #[test]
    fn losing_access_is_remembered_until_it_is_hidden() {
        let (_dir, conn) = conn();
        let sees = |now| record_access(&conn, now).unwrap();
        // Never let in, so there is nothing to miss.
        assert!(!sees(false));
        assert!(sees(true));
        assert!(sees(false));
        // Home's Hide button writes this.
        db::set_setting(&conn, "calendar_connected", "false").unwrap();
        assert!(!sees(false));
        assert!(sees(true) && sees(false));
    }
}

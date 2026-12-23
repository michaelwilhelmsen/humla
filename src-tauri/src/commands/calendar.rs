//! The calendar's commands (#298): Home's Up next, Settings → Calendar, the
//! note an event opens and what that note shows of it. What its banner keeps in
//! the database is here too.

use chrono::{Local, TimeZone};
use rusqlite::Connection;
use serde::{de::DeserializeOwned, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::calendar::{
    self, Access, Calendar, Meeting, NoteMeeting, Settings, Silenced, SwitchedOff, UpNext,
};
use crate::interface_language::{self, errors::ErrorText};
use crate::{db, AppState};

/// The calendars the user has switched off.
const SWITCHED_OFF: &str = "calendars_off";
/// "true" once Humla has read the calendar, so that Home says when access is
/// lost. Hiding that sets it back.
const CONNECTED: &str = "calendar_connected";
/// "false" when the user wants no calendar banner.
pub(crate) const PROMPTS: &str = "calendar_prompts";
/// The series the user wants no calendar banner for.
const SILENCED: &str = "calendar_silenced";

/// The list stored under `key`.
fn stored_list<T: DeserializeOwned>(conn: &Connection, key: &str) -> anyhow::Result<Vec<T>> {
    match db::get_setting(conn, key)? {
        Some(json) => Ok(serde_json::from_str(&json)?),
        None => Ok(Vec::new()),
    }
}

/// Stores what `change` makes of the list under `key`, and returns it.
fn update_list<T: DeserializeOwned + Serialize + PartialEq>(
    conn: &Connection,
    key: &str,
    change: impl FnOnce(&[T]) -> Vec<T>,
) -> anyhow::Result<Vec<T>> {
    let stored = stored_list(conn, key)?;
    let updated = change(&stored);
    if updated != stored {
        db::set_setting(conn, key, &serde_json::to_string(&updated)?)?;
    }
    Ok(updated)
}

/// Whether Humla has been let into the calendar, now or before.
fn is_connected(conn: &Connection) -> bool {
    db::get_setting(conn, CONNECTED).is_ok_and(|v| v.as_deref() == Some("true"))
}

fn remember_access(conn: &Connection) -> anyhow::Result<()> {
    if !is_connected(conn) {
        db::set_setting(conn, CONNECTED, "true")?;
    }
    Ok(())
}

/// The note an occurrence has, else the note `open`, else a new one, and
/// whether that wrote to it. `open` is left alone if it is another
/// occurrence's, or if teammates can see it. In a shared workspace a new one
/// starts private: the event's title says who is meeting about what, and
/// nobody has chosen to share it.
fn note_for(
    conn: &Connection,
    keys: &[String],
    starts_at: i64,
    title: &str,
    open: Option<&str>,
) -> anyhow::Result<(db::Note, bool)> {
    let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
    let workspace = super::cloud::active_workspace(conn);
    let tx = conn.unchecked_transaction()?;
    let found = match (db::note_for_event(conn, keys, &workspace)?, open) {
        (None, Some(open)) if db::event_keys(conn, open)?.is_empty() => {
            Some(db::get_note(conn, open)?).filter(is_only_mine)
        }
        (own, _) => own,
    };
    let (id, title) = match found {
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
    is_only_mine(note) && crate::menubar::is_replaceable_title(&note.title)
}

/// Whether no teammate can see `note`.
fn is_only_mine(note: &db::Note) -> bool {
    note.workspace_id.is_empty() || (note.private && note.shared_with.is_empty())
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
        Err(missing) => {
            calendar::shut_out(app);
            return Ok(Err(missing));
        }
    };
    let state = app.state::<AppState>();
    let conn = state.db.lock();
    let stored = remember_access(&conn)
        .and_then(|()| update_list(&conn, SWITCHED_OFF, |stored| change(&calendars, stored)))
        .map_err(super::conn_command_err(&conn))?;
    Ok(Ok((calendars, stored)))
}

/// Reads the day ahead for the banner. False when the calendar didn't answer.
pub(crate) async fn read_day_ahead(app: &AppHandle) -> bool {
    match calendars(app, calendar::refreshed).await {
        Ok(Ok((calendars, stored))) => {
            calendar::read(app, &calendars, &stored, calendar::DAY).await.is_some()
        }
        Ok(Err(_)) => true,
        Err(_) => false,
    }
}

pub(crate) fn calendar_connected(app: &AppHandle) -> bool {
    is_connected(&app.state::<AppState>().db.lock())
}

/// Whether the user wants the calendar banner, and the series they don't want
/// it for.
pub(crate) fn banner_settings(app: &AppHandle) -> (bool, Vec<Silenced>) {
    let state = app.state::<AppState>();
    let conn = state.db.lock();
    let on = db::get_setting(&conn, PROMPTS).ok().flatten().as_deref() != Some("false");
    (on, stored_list(&conn, SILENCED).unwrap_or_default())
}

/// Turns the banner off for `meeting`'s series.
pub(crate) fn silence_series(app: &AppHandle, meeting: &Meeting) {
    let state = app.state::<AppState>();
    let saved = update_list(&state.db.lock(), SILENCED, |stored| calendar::silence(stored, meeting));
    if let Err(e) = saved {
        eprintln!("[calendar] couldn't store the silenced series: {e}");
    }
}

/// The note `meeting` has, if any.
pub(crate) fn note_of_meeting(app: &AppHandle, meeting: &Meeting) -> Option<String> {
    let state = app.state::<AppState>();
    let conn = state.db.lock();
    let workspace = super::cloud::active_workspace(&conn);
    db::note_for_event(&conn, &meeting.keys, &workspace).ok().flatten().map(|note| note.id)
}

/// The keys of the occurrence `note_id` is the note of; none for another note.
pub(crate) fn event_keys(app: &AppHandle, note_id: &str) -> Vec<String> {
    db::event_keys(&app.state::<AppState>().db.lock(), note_id).unwrap_or_default()
}

/// The note to record `meeting` into, where `open` is one on screen that
/// nothing is recorded into yet.
pub(crate) fn note_to_record(app: &AppHandle, meeting: &Meeting, open: Option<&str>) -> Result<String, String> {
    let note = occurrence_note(&app.state(), &meeting.keys, meeting.starts_at, &meeting.title, open)?;
    let _ = app.emit("notes_changed", ());
    Ok(note.id)
}

fn occurrence_note(
    state: &AppState,
    keys: &[String],
    starts_at: i64,
    title: &str,
    open: Option<&str>,
) -> Result<db::Note, String> {
    let (note, changed) = {
        let conn = state.db.lock();
        note_for(&conn, keys, starts_at, title, open).map_err(super::conn_command_err(&conn))?
    }; // drop the db guard before pinging sync (see the SyncObserver contract)
    if changed {
        state.sync.note_upserted(&note.id);
    }
    Ok(note)
}

#[tauri::command]
pub async fn calendar_access(app: AppHandle) -> Result<&'static str, String> {
    Ok(answered(&app, calendar::access().await)?.label())
}

#[tauri::command]
pub async fn calendar_up_next(app: AppHandle) -> Result<UpNext, String> {
    match calendars(&app, calendar::refreshed).await? {
        Ok((calendars, stored)) => {
            answered(&app, calendar::up_next(&app, &calendars, &stored).await)
        }
        Err(missing) if calendar_connected(&app) => Ok(UpNext::Blocked { access: missing.label() }),
        Err(_) => Ok(UpNext::Off),
    }
}

#[tauri::command]
pub async fn calendar_settings(app: AppHandle) -> Result<Settings, String> {
    match calendars(&app, calendar::refreshed).await? {
        Ok((calendars, stored)) => {
            let (_, silenced) = banner_settings(&app);
            answered(&app, calendar::settings(&calendars, &stored, silenced, db::now_ms()).await)
        }
        Err(missing) => Ok(Settings::without_access(missing)),
    }
}

/// Turns the banner back on for the silenced series `id`.
#[tauri::command]
pub fn calendar_unsilence(app: AppHandle, state: State<AppState>, id: String) -> Result<(), String> {
    {
        let conn = state.db.lock();
        update_list(&conn, SILENCED, |stored| calendar::undo(stored, &id))
            .map_err(super::conn_command_err(&conn))?;
    }
    calendar::look_again(&app);
    Ok(())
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
    occurrence_note(&state, &keys, starts_at, &title, None)
}

/// Whether `note_id` is a meeting's note. Reads the database only.
#[tauri::command]
pub fn calendar_has_meeting(state: State<AppState>, note_id: String) -> Result<bool, String> {
    let conn = state.db.lock();
    let start = db::event_start(&conn, &note_id).map_err(super::conn_command_err(&conn))?;
    Ok(start.is_some())
}

/// What the calendar has now on the meeting `note_id` is the note of.
#[tauri::command]
pub async fn calendar_note_meeting(app: AppHandle, note_id: String) -> Result<NoteMeeting, String> {
    let (keys, starts_at) = {
        let state = app.state::<AppState>();
        let conn = state.db.lock();
        let read = || Ok((db::event_keys(&conn, &note_id)?, db::event_start(&conn, &note_id)?));
        read().map_err(super::conn_command_err(&conn))?
    };
    let Some(starts_at) = starts_at else { return Ok(NoteMeeting::Missing) };
    match calendars(&app, calendar::refreshed).await? {
        Ok((calendars, stored)) => {
            answered(&app, calendar::note_meeting(&calendars, &stored, keys, starts_at).await)
        }
        Err(missing) => Ok(NoteMeeting::Blocked { access: missing.label() }),
    }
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
        note_for(conn, &keys, START, title, None).unwrap()
    }

    /// The meeting is recorded while the note `on_screen` is open.
    fn record(conn: &Connection, key: &str, title: &str, on_screen: &str) -> db::Note {
        note_for(conn, &[key.to_string()], START, title, Some(on_screen)).unwrap().0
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
        let (again, changed) = note_for(&conn, &keys, START + 3 * 60 * 60 * 1000, " ", None).unwrap();
        assert_eq!((again.title, changed), (first.title, false));
    }

    #[test]
    fn switched_off_calendars_are_stored_only_when_they_change() {
        let (_dir, conn) = conn();
        let update = |change: fn(&[SwitchedOff]) -> Vec<SwitchedOff>| {
            update_list(&conn, SWITCHED_OFF, change).unwrap()
        };
        assert!(update(|stored| stored.to_vec()).is_empty());
        assert_eq!(db::get_setting(&conn, "calendars_off").unwrap(), None);

        let off = r#"[{"id":"1","title":"Family","kind":"caldav","account":"Google"}]"#;
        db::set_setting(&conn, "calendars_off", off).unwrap();
        assert_eq!(update(|stored| stored.to_vec()).len(), 1);
        assert_eq!(db::get_setting(&conn, "calendars_off").unwrap().as_deref(), Some(off));

        update(|_| Vec::new());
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
    fn a_meeting_records_into_the_note_on_screen_unless_either_has_another() {
        let (_dir, conn) = conn();
        let mine = crate::commands::notes::create_with_defaults(&conn, None).unwrap();
        let note = record(&conn, "a", "Weekly sync", &mine.id);
        assert_eq!((&note.id, note.title.as_str()), (&mine.id, "Weekly sync"));

        // That note is the first meeting's now, and the second gets its own.
        let next = record(&conn, "b", "Design review", &mine.id);
        assert_ne!(next.id, mine.id);
        let blank = crate::commands::notes::create_with_defaults(&conn, None).unwrap();
        assert_eq!(record(&conn, "b", "Design review", &blank.id).id, next.id);
    }

    /// The transcript and the summary would sync to them.
    #[test]
    fn a_meeting_never_records_into_a_note_on_screen_that_teammates_can_see() {
        let (_dir, conn) = conn();
        db::set_setting(&conn, "cloud_workspace_id", "w1").unwrap();
        let on_screen = |private: bool, shared_with: &[String]| {
            let id = crate::commands::notes::create_with_defaults(&conn, None).unwrap().id;
            db::set_note_private(&conn, &id, private).unwrap();
            db::set_note_shared_with(&conn, &id, shared_with).unwrap();
            id
        };
        for (key, seen) in [("a", on_screen(false, &[])), ("b", on_screen(true, &["kari".to_string()]))] {
            let note = record(&conn, key, "Salary review", &seen);
            assert_ne!(note.id, seen, "{key}");
            assert!(note.private && note.shared_with.is_empty(), "{key}");
        }
        let mine = on_screen(true, &[]);
        assert_eq!(record(&conn, "c", "Salary review", &mine).id, mine);
    }

    #[test]
    fn the_note_on_screen_keeps_a_title_the_user_chose() {
        let (_dir, conn) = conn();
        let mine = crate::commands::notes::create_with_defaults(&conn, None).unwrap();
        let agenda = db::NotePatch { title: Some("Agenda".into()), ..Default::default() };
        db::update_note(&conn, &mine.id, &agenda).unwrap();
        assert_eq!(record(&conn, "a", "Weekly sync", &mine.id).title, "Agenda");
    }

    #[test]
    fn a_note_that_cant_be_tied_to_its_event_is_not_left_behind() {
        let (_dir, conn) = conn();
        conn.execute_batch(
            "CREATE TRIGGER refuse BEFORE INSERT ON note_events
             BEGIN SELECT RAISE(ABORT, 'refused'); END;",
        )
        .unwrap();
        assert!(note_for(&conn, &["a".to_string()], START, "Weekly sync", None).is_err());
        assert!(db::list_notes(&conn, "").unwrap().is_empty());
    }

    #[test]
    fn losing_access_is_remembered_until_it_is_hidden() {
        let (_dir, conn) = conn();
        // Never let in, so there is nothing to miss.
        assert!(!is_connected(&conn));
        remember_access(&conn).unwrap();
        assert!(is_connected(&conn));
        // Home's Hide button writes this.
        db::set_setting(&conn, "calendar_connected", "false").unwrap();
        assert!(!is_connected(&conn));
        remember_access(&conn).unwrap();
        assert!(is_connected(&conn));
    }
}

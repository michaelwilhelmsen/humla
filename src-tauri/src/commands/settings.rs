//! Settings key-value commands over `db::*`, surfaced to the frontend via
//! `commands::settings_*` (re-exported from the parent module). Writing a
//! setting the meeting monitor or the calendar banner goes by tells it.

use crate::{calendar, db, interface_language, mic_monitor, AppState};
use serde::Serialize;
use tauri::{AppHandle, State};

#[tauri::command]
pub fn settings_get(state: State<AppState>, key: String) -> Result<Option<String>, String> {
    let conn = state.db.lock();
    db::get_setting(&conn, &key).map_err(super::conn_command_err(&conn))
}

#[tauri::command]
pub fn settings_set(app: AppHandle, state: State<AppState>, key: String, value: String) -> Result<(), String> {
    {
        let conn = state.db.lock();
        db::set_setting(&conn, &key, &value).map_err(super::conn_command_err(&conn))?;
    }
    if mic_monitor::watches(&key) {
        mic_monitor::refresh(&app);
    }
    if key == super::PROMPTS {
        calendar::look_again(&app);
    }
    Ok(())
}

/// The interface language: what the user picked (`None` = match macOS) and the
/// language that resolves to.
#[derive(Serialize)]
pub struct InterfaceLanguage {
    choice: Option<String>,
    locale: &'static str,
    /// The language a configuration profile sets as the default, if any.
    managed: Option<&'static str>,
}

fn interface_language_now(conn: &rusqlite::Connection) -> Result<InterfaceLanguage, String> {
    let choice = db::get_setting(conn, interface_language::SETTING).map_err(super::conn_command_err(conn))?;
    let managed = crate::org_policy::managed()
        .interface_language
        .and_then(|tag| interface_language::Locale::from_tag(&tag))
        .map(|l| l.tag());
    Ok(InterfaceLanguage { choice, locale: interface_language::current(conn).tag(), managed })
}

#[tauri::command]
pub fn interface_language_get(state: State<AppState>) -> Result<InterfaceLanguage, String> {
    interface_language_now(&state.db.lock())
}

/// An empty `choice` goes back to matching macOS.
#[tauri::command]
pub fn interface_language_set(
    app: AppHandle,
    state: State<AppState>,
    choice: String,
) -> Result<InterfaceLanguage, String> {
    let answer = set_interface_language(&state.db.lock(), &choice)?;
    crate::menubar::apply_interface_language(&app);
    Ok(answer)
}

fn set_interface_language(conn: &rusqlite::Connection, choice: &str) -> Result<InterfaceLanguage, String> {
    if choice.is_empty() {
        db::delete_setting(conn, interface_language::SETTING).map_err(super::conn_command_err(conn))?;
    } else if interface_language::Locale::from_tag(choice).is_some() {
        db::set_setting(conn, interface_language::SETTING, choice).map_err(super::conn_command_err(conn))?;
    } else {
        return Err(format!("unknown interface language {choice:?}"));
    }
    interface_language_now(conn)
}

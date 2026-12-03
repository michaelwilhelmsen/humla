//! Settings key-value commands over `db::*`, surfaced to the frontend via
//! `commands::settings_*` (re-exported from the parent module). Writing a
//! setting the meeting monitor reads restarts it.

use super::err;
use crate::{db, mic_monitor, AppState};
use tauri::{AppHandle, State};

#[tauri::command]
pub fn settings_get(state: State<AppState>, key: String) -> Result<Option<String>, String> {
    let conn = state.db.lock();
    db::get_setting(&conn, &key).map_err(err)
}

#[tauri::command]
pub fn settings_set(app: AppHandle, state: State<AppState>, key: String, value: String) -> Result<(), String> {
    db::set_setting(&state.db.lock(), &key, &value).map_err(err)?;
    if mic_monitor::watches(&key) {
        mic_monitor::refresh(&app);
    }
    Ok(())
}

/// Whether this Mac can run meeting detection (macOS 14 and later).
#[tauri::command]
pub fn meeting_detection_supported() -> bool {
    mic_monitor::supported()
}

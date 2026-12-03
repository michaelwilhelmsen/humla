//! The window's answer to an accepted meeting prompt (#86).

use tauri::AppHandle;

use crate::{auto_detect, db};

/// Record the accepted meeting into `note_id`, the note on screen, while it
/// holds no meeting yet; else into a new note. Returns the note recording.
#[tauri::command]
pub async fn meeting_record(app: AppHandle, note_id: Option<String>) -> Result<db::Note, String> {
    auto_detect::record_accepted(&app, note_id).await
}

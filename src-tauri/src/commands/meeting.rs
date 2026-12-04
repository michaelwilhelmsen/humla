//! Meeting detection's commands: whether this Mac can run it, and the window's
//! answer to an accepted meeting prompt (#86).

use tauri::AppHandle;

use crate::{auto_detect, db, mic_monitor};

/// Whether this Mac can run meeting detection (macOS 14 and later).
#[tauri::command]
pub fn meeting_detection_supported() -> bool {
    mic_monitor::supported()
}

/// Record the accepted meeting into `note_id`, the note on screen, while
/// nothing has been recorded into it; else into a new note. Returns the note
/// recording.
#[tauri::command]
pub async fn meeting_record(app: AppHandle, note_id: Option<String>) -> Result<db::Note, String> {
    auto_detect::record_accepted(&app, note_id).await
}

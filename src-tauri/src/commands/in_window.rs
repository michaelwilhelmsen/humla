//! The notifications Humla shows in its own window.

use tauri::AppHandle;

use crate::{calendar, notifications};

#[tauri::command]
pub fn window_notifications() -> Vec<notifications::Shown> {
    notifications::in_window()
}

/// `action` is the button pressed, or none if the notification was closed.
#[tauri::command]
pub fn window_notification_answer(app: AppHandle, id: String, action: Option<String>) {
    if action.is_none() {
        calendar::closed(&app, &id);
    }
    notifications::answered_in_window(&app, &id, action);
}

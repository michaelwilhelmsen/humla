//! The notifications Humla shows in its own window.

use tauri::AppHandle;

use crate::notifications;

#[tauri::command]
pub fn window_notifications() -> Vec<notifications::Shown> {
    notifications::in_window()
}

/// `action` is the button pressed, or none if the notification was closed.
#[tauri::command]
pub fn window_notification_answer(app: AppHandle, id: String, action: Option<String>) {
    notifications::answered_in_window(&app, &id, action);
}

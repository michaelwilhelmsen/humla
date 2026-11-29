//! Windows toasts, with buttons and clicks reported like macOS's. Windows asks
//! no per-app permission: a user who turned Humla's notifications off in
//! Settings simply never sees them.

use std::sync::OnceLock;

use tauri::{AppHandle, Emitter};
use tauri_winrt_notification::Toast;

use super::{Authorization, Category, Notification, Response, RESPONSE_EVENT};

static APP: OnceLock<AppHandle> = OnceLock::new();

#[derive(Clone, Copy)]
pub(super) struct Center;

impl Center {
    pub(super) fn get() -> Option<Center> {
        Some(Center)
    }

    pub(super) async fn authorization(self) -> Authorization {
        Authorization::Granted
    }

    pub(super) async fn request(self) {}

    pub(super) fn install(self, app: AppHandle) {
        let _ = APP.set(app);
    }

    pub(super) fn register(self, _categories: &[Category]) {}

    pub(super) async fn registered(self) {}

    pub(super) async fn post(
        self,
        notification: &Notification,
        _category: Option<&str>,
    ) -> Result<(), String> {
        let mut toast = Toast::new(app_id()).title(&notification.title).text1(&notification.body);
        for action in &notification.actions {
            toast = toast.add_button(&action.title, &action.id);
        }
        let id = notification.id.clone();
        toast
            .on_activated(move |action| {
                let response = Response { id: id.clone(), action };
                if let Some(app) = APP.get() {
                    if let Err(e) = app.emit(RESPONSE_EVENT, &response) {
                        eprintln!("[notifications] couldn't report a click: {e}");
                    }
                }
                Ok(())
            })
            .show()
            .map_err(|e| e.to_string())
    }

    /// Toasts carry no tag Humla could take one back by.
    pub(super) fn remove(self, _id: &str) {}
}

/// The installer registers the bundle identifier as the app's user model id;
/// a dev build has none, so its toasts borrow PowerShell's.
fn app_id() -> &'static str {
    if cfg!(debug_assertions) {
        Toast::POWERSHELL_APP_ID
    } else {
        "no.humla.app"
    }
}

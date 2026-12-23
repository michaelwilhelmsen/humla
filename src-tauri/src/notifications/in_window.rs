//! The notifications up in Humla's own window. macOS can leave out the banner
//! of the app in front, so the window shows those itself.

use std::time::Duration;

use parking_lot::Mutex;
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::time::Instant;

use super::Action;

/// Carries every notification up in the window, each time one comes or goes.
const EVENT: &str = "window_notifications";
/// How long one without buttons stays. Nothing takes that kind back.
const STAYS: Duration = Duration::from_secs(8);

/// A notification as the window shows it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct Shown {
    pub id: String,
    pub title: String,
    pub body: String,
    pub actions: Vec<Action>,
}

static UP: Mutex<Up> = Mutex::new(Up(Vec::new()));

pub(super) fn show(app: &AppHandle, shown: Shown) {
    let leaves = shown.actions.is_empty().then(|| Instant::now() + STAYS);
    change(app, |up| {
        up.add(shown, leaves);
        true
    });
    if let Some(leaves) = leaves {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep_until(leaves).await;
            change(&app, |up| up.remove_due(leaves));
        });
    }
}

/// Takes notification `id` out of the window, and says whether it was there.
pub(super) fn remove(app: &AppHandle, id: &str) -> bool {
    change(app, |up| up.remove(id))
}

pub(super) fn all() -> Vec<Shown> {
    UP.lock().shown().into_iter().cloned().collect()
}

fn change(app: &AppHandle, change: impl FnOnce(&mut Up) -> bool) -> bool {
    let mut up = UP.lock();
    let changed = change(&mut up);
    // Under the lock, so the window hears of the changes in order.
    if changed {
        if let Err(e) = app.emit(EVENT, up.shown()) {
            eprintln!("[notifications] couldn't tell the window: {e}");
        }
    }
    changed
}

/// Those up, each with when it leaves if nobody answers it.
struct Up(Vec<(Shown, Option<Instant>)>);

impl Up {
    fn shown(&self) -> Vec<&Shown> {
        self.0.iter().map(|(shown, _)| shown).collect()
    }

    /// Posted again under its id, a notification takes its own place.
    fn add(&mut self, shown: Shown, leaves: Option<Instant>) {
        match self.0.iter_mut().find(|(up, _)| up.id == shown.id) {
            Some(up) => *up = (shown, leaves),
            None => self.0.push((shown, leaves)),
        }
    }

    fn remove(&mut self, id: &str) -> bool {
        self.keep(|shown, _| shown.id != id)
    }

    fn remove_due(&mut self, now: Instant) -> bool {
        self.keep(|_, leaves| leaves.is_none_or(|at| at > now))
    }

    /// Whether any had to go.
    fn keep(&mut self, stays: impl Fn(&Shown, Option<Instant>) -> bool) -> bool {
        let before = self.0.len();
        self.0.retain(|(shown, leaves)| stays(shown, *leaves));
        self.0.len() < before
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shown(id: &str, title: &str) -> Shown {
        Shown { id: id.into(), title: title.into(), body: String::new(), actions: Vec::new() }
    }

    fn titles(up: &Up) -> Vec<&str> {
        up.shown().iter().map(|up| up.title.as_str()).collect()
    }

    #[test]
    fn a_notification_posted_again_replaces_the_first_one() {
        let mut up = Up(Vec::new());
        up.add(shown("n-1", "Take notes for Weekly sync?"), None);
        up.add(shown("n-2", "Take notes for Design review?"), None);
        up.add(shown("n-1", "Take notes for Weekly sync (short)?"), None);
        assert_eq!(titles(&up), ["Take notes for Weekly sync (short)?", "Take notes for Design review?"]);
    }

    #[test]
    fn a_notification_posted_again_stays_its_full_time() {
        let (first, second) = (Instant::now(), Instant::now() + STAYS);
        let mut up = Up(Vec::new());
        up.add(shown("n-1", "Recording paused"), Some(first));
        up.add(shown("n-1", "Recording paused"), Some(second));
        assert!(!up.remove_due(first));
        assert!(up.remove_due(second));
    }

    #[test]
    fn one_that_waits_for_an_answer_never_leaves_by_itself() {
        let mut up = Up(Vec::new());
        up.add(shown("n-1", "Take notes for Weekly sync?"), None);
        assert!(!up.remove_due(Instant::now() + STAYS));
    }

    #[test]
    fn only_one_that_is_up_can_be_taken_down() {
        let mut up = Up(Vec::new());
        up.add(shown("n-1", "Meeting detected"), None);
        assert!(!up.remove("n-2"));
        assert!(up.remove("n-1"));
        assert!(!up.remove("n-1"));
    }
}

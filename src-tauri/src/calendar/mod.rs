//! The user's calendar (#298), read through EventKit in this process: the
//! meetings coming up, and the access and switches behind them. An event is
//! read again each time and never logged. What is kept of one is its title, on
//! the note the user opens for it, and its keys and start (`note_events`).

// Off macOS there is no calendar to read, so the rules have no caller there.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

mod event;
mod links;
mod overview;
#[cfg(target_os = "macos")]
mod store;
#[cfg(not(target_os = "macos"))]
#[path = "store_other.rs"]
mod store;
mod switches;
mod up_next;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use overview::Account;
pub(crate) use switches::{refreshed, switch, Calendar, SwitchedOff};
use up_next::Meeting;

const DAY: i64 = 24 * 60 * 60 * 1000;

/// macOS's answer to whether Humla may read the calendar.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Access {
    Granted,
    Denied,
    Restricted,
    /// Adding events only, which reads nothing.
    WriteOnly,
    NotDetermined,
    Unknown,
    /// Full access came with macOS 14.
    Unsupported,
}

impl Access {
    /// In the vocabulary of `PermissionStatus` (src/lib/ipc.ts).
    pub(crate) fn label(self) -> &'static str {
        match self {
            Access::Granted => "granted",
            Access::Denied => "denied",
            Access::Restricted => "restricted",
            Access::WriteOnly => "write_only",
            Access::NotDetermined => "not_determined",
            Access::Unknown => "unknown",
            Access::Unsupported => "unsupported",
        }
    }
}

/// What Home shows.
#[derive(Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
#[cfg_attr(test, derive(Debug, PartialEq))]
pub(crate) enum UpNext {
    /// Nothing: Humla was never let in, or every calendar is switched off.
    Off,
    /// Humla has read the calendar before and can't now.
    Blocked { access: &'static str },
    Meetings { meetings: Vec<Meeting> },
}

/// What Settings → Calendar shows.
#[derive(Serialize)]
pub(crate) struct Settings {
    access: &'static str,
    /// Empty without access.
    accounts: Vec<Account>,
}

impl Settings {
    pub(crate) fn without_access(access: Access) -> Self {
        Settings { access: access.label(), accounts: Vec::new() }
    }
}

/// Below macOS 14 no EventKit call is made.
fn supported() -> bool {
    crate::mic_monitor::supported()
}

/// Asks macOS, which shows its prompt only while nothing has been answered,
/// and waits for the answer.
pub(crate) async fn request(app: &AppHandle) {
    if supported() {
        store::request().await;
        changed(app);
    }
}

/// Tells the window to read the calendar again.
pub(crate) fn changed(app: &AppHandle) {
    let _ = app.emit("calendar_changed", ());
}

/// Runs in `setup`.
pub(crate) fn install(app: &AppHandle) {
    if supported() {
        let app = app.clone();
        store::observe(move || changed(&app));
    }
}

/// The user's calendars, or the access that keeps Humla from them. `None` when
/// the calendar doesn't answer, here and below.
pub(crate) async fn calendars() -> Option<Result<Vec<Calendar>, Access>> {
    if supported() {
        store::calendars().await
    } else {
        Some(Err(Access::Unsupported))
    }
}

/// The coming week's meetings on those of `calendars` that are on.
pub(crate) async fn up_next(calendars: &[Calendar], stored: &[SwitchedOff], now: i64) -> Option<UpNext> {
    let on = switches::on(calendars, stored);
    if on.is_empty() {
        return Some(UpNext::Off);
    }
    let events = store::events(on, now, now + 7 * DAY).await?;
    Some(UpNext::Meetings { meetings: up_next::list(events, now) })
}

pub(crate) async fn settings(calendars: &[Calendar], stored: &[SwitchedOff], now: i64) -> Option<Settings> {
    let events = store::events(calendars.to_vec(), now - 28 * DAY, now + 28 * DAY).await?;
    let accounts = overview::accounts(calendars, stored, &events, now);
    Some(Settings { access: Access::Granted.label(), accounts })
}

#[cfg(test)]
mod tests {
    use super::event::fixture::{hold, meeting};
    use super::event::{Event, Rights};
    use super::switches::fixture::{calendar, exchange};
    use super::*;

    /// What the window reads, pinned with `UpNext.test.tsx` and
    /// `Calendar.test.tsx` by `src/lib/calendarVectors.json`.
    #[test]
    fn answers_keep_the_shape_the_window_reads() {
        let vectors: serde_json::Value =
            serde_json::from_str(include_str!("../../../src/lib/calendarVectors.json")).unwrap();

        const NOON: i64 = 1_815_393_600_000;
        let call = || Some("meet/abc".to_owned());
        let events = vec![
            Event { call: call(), ..meeting("invitation", NOON) },
            Event { call: call(), ..hold("copy", NOON) },
        ];
        let states = [
            UpNext::Off,
            UpNext::Blocked { access: Access::Denied.label() },
            UpNext::Meetings { meetings: up_next::list(events, NOON) },
        ];
        assert_eq!(serde_json::to_value(states).unwrap(), vectors["upNext"]);

        let calendars = [
            calendar("1", "Work"),
            Calendar { rights: Rights::ReadOnly, ..calendar("2", "Team") },
            Calendar { rights: Rights::Managed, ..calendar("3", "Hege") },
            exchange("4"),
        ];
        let stored = switch(&calendars, &[], &["1"], false);
        let bare = [Event { calendar: "2".to_owned(), ..hold("a", NOON) }];
        let settings = Settings {
            access: Access::Granted.label(),
            accounts: overview::accounts(&calendars, &stored, &bare, NOON),
        };
        assert_eq!(serde_json::to_value(settings).unwrap(), vectors["settings"]);
    }
}

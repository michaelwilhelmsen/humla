//! The user's calendar (#298), read through EventKit in this process: the
//! meetings coming up, and the access and switches behind them. An event is
//! read again each time and never logged. What is kept of one is its title, on
//! the note the user opens for it, and its keys and start (`note_events`).

// Off macOS there is no calendar to read, so the rules have no caller there.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

mod banner;
mod details;
mod event;
mod links;
mod overview;
mod planner;
#[cfg(target_os = "macos")]
mod presence;
#[cfg(not(target_os = "macos"))]
#[path = "presence_other.rs"]
mod presence;
mod reading;
mod silence;
mod stop_offer;
#[cfg(target_os = "macos")]
mod store;
#[cfg(not(target_os = "macos"))]
#[path = "store_other.rs"]
mod store;
mod switches;
mod up_next;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

pub(crate) use banner::{
    closed, look_again, meeting_of_call, meeting_of_note, pressed, recorded, shut_out, withdraw_banners,
};
use details::Details;
use overview::Account;
pub(crate) use planner::{Call, Slot};
pub(crate) use silence::{silence, undo, Silenced};
pub(crate) use stop_offer::Overdue;
pub(crate) use switches::{refreshed, switch, Calendar, SwitchedOff};
#[cfg(test)]
pub(crate) use up_next::fixture;
pub(crate) use up_next::Meeting;

pub(crate) const DAY: i64 = 24 * 60 * 60 * 1000;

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

/// What the calendar has on the meeting a note is for.
#[derive(Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
#[cfg_attr(test, derive(Debug, PartialEq))]
pub(crate) enum NoteMeeting {
    Found { meeting: Details },
    /// Which doesn't mean it is deleted: a calendar can drop out and come back.
    Missing,
    Blocked { access: &'static str },
}

/// What Settings → Calendar shows.
#[derive(Serialize)]
pub(crate) struct Settings {
    access: &'static str,
    /// Empty without access.
    accounts: Vec<Account>,
    /// The series the banner is off for, last silenced first. Empty without
    /// access.
    silenced: Vec<SilencedSeries>,
}

#[derive(Serialize)]
struct SilencedSeries {
    id: String,
    title: String,
}

impl Settings {
    pub(crate) fn without_access(access: Access) -> Self {
        Settings { access: access.label(), accounts: Vec::new(), silenced: Vec::new() }
    }

    fn new(accounts: Vec<Account>, silenced: Vec<Silenced>) -> Self {
        let series = |s: Silenced| Some(SilencedSeries { id: s.series.into_iter().next()?, title: s.title });
        let silenced = silenced.into_iter().rev().filter_map(series).collect();
        Settings { access: Access::Granted.label(), accounts, silenced }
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

/// Has the window and the banner read the calendar again.
pub(crate) fn changed(app: &AppHandle) {
    tell_window(app);
    banner::changed(app);
}

fn tell_window(app: &AppHandle) {
    let _ = app.emit("calendar_changed", ());
}

/// Runs in `setup`.
pub(crate) fn install(app: &AppHandle) {
    if supported() {
        banner::install(app);
        let app = app.clone();
        store::observe(move || changed(&app));
    }
}

/// Whether Humla may read the calendar. `None` when the calendar doesn't
/// answer, here and below.
pub(crate) async fn access() -> Option<Access> {
    if supported() {
        store::current_access().await
    } else {
        Some(Access::Unsupported)
    }
}

/// The user's calendars, or the access that keeps Humla from them.
pub(crate) async fn calendars() -> Option<Result<Vec<Calendar>, Access>> {
    if supported() {
        store::calendars().await
    } else {
        Some(Err(Access::Unsupported))
    }
}

/// The meetings of the time `ahead` on those of `calendars` that are on, which
/// the banner goes by from now on too. `None` inside when every one is off.
pub(crate) async fn read(
    app: &AppHandle,
    calendars: &[Calendar],
    stored: &[SwitchedOff],
    ahead: i64,
) -> Option<Option<Vec<Meeting>>> {
    let now = crate::db::now_ms();
    let on = switches::on(calendars, stored);
    if on.is_empty() {
        banner::read_meetings(app, &[], calendars, now);
        return Some(None);
    }
    let meetings = up_next::meetings(store::events(on, now, now + ahead).await?, now);
    banner::read_meetings(app, &meetings, calendars, now);
    Some(Some(meetings))
}

/// The coming week for Home.
pub(crate) async fn up_next(app: &AppHandle, calendars: &[Calendar], stored: &[SwitchedOff]) -> Option<UpNext> {
    let read = read(app, calendars, stored, 7 * DAY).await?;
    look_again(app);
    Some(match read {
        Some(meetings) => UpNext::Meetings { meetings: up_next::list(meetings, crate::db::now_ms()) },
        None => UpNext::Off,
    })
}

/// The occurrence that goes by `keys`, on those of `calendars` that are on.
pub(crate) async fn note_meeting(
    calendars: &[Calendar],
    stored: &[SwitchedOff],
    keys: Vec<String>,
    starts_at: i64,
) -> Option<NoteMeeting> {
    let copies = store::invitations(switches::on(calendars, stored), keys, starts_at).await?;
    Some(match details::details(copies) {
        Some(meeting) => NoteMeeting::Found { meeting },
        None => NoteMeeting::Missing,
    })
}

pub(crate) async fn settings(
    calendars: &[Calendar],
    stored: &[SwitchedOff],
    silenced: Vec<Silenced>,
    now: i64,
) -> Option<Settings> {
    let events = store::events(calendars.to_vec(), now - 28 * DAY, now + 28 * DAY).await?;
    Some(Settings::new(overview::accounts(calendars, stored, &events, now), silenced))
}

#[cfg(test)]
mod tests {
    use super::details::{fixture::invitation, Invitation};
    use super::event::fixture::{hold, meeting};
    use super::event::{Event, Rights};
    use super::switches::fixture::{calendar, exchange};
    use super::*;

    /// What the window reads, pinned with `UpNext.test.tsx`,
    /// `Calendar.test.tsx` and `MeetingDetails.test.tsx` by
    /// `src/lib/calendarVectors.json`.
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
            UpNext::Meetings { meetings: up_next::list(up_next::meetings(events, NOON), NOON) },
        ];
        assert_eq!(serde_json::to_value(states).unwrap(), vectors["upNext"]);

        let copy = Invitation {
            location: Some("https://meet.google.com/abc-defg-hij".to_owned()),
            notes: Some("1. Budget\n2. Hiring".to_owned()),
            ..invitation("invitation", NOON)
        };
        let states = [
            NoteMeeting::Found { meeting: details::details(vec![copy]).unwrap() },
            NoteMeeting::Missing,
            NoteMeeting::Blocked { access: Access::Denied.label() },
        ];
        assert_eq!(serde_json::to_value(states).unwrap(), vectors["noteMeeting"]);

        let calendars = [
            calendar("1", "Work"),
            Calendar { rights: Rights::ReadOnly, ..calendar("2", "Team") },
            Calendar { rights: Rights::Managed, ..calendar("3", "Hege") },
            exchange("4"),
        ];
        let stored = switch(&calendars, &[], &["1"], false);
        let bare = [Event { calendar: "2".to_owned(), ..hold("a", NOON) }];
        let silenced = silence(&silence(&[], &fixture::weekly(0)), &fixture::standup(0));
        let settings = Settings::new(overview::accounts(&calendars, &stored, &bare, NOON), silenced);
        assert_eq!(serde_json::to_value(settings).unwrap(), vectors["settings"]);
    }
}

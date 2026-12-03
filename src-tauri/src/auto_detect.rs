//! What Humla does with a meeting the monitor detected (#83): a prompt to take
//! notes, and the recording it starts (#86).
//!
//! Accepting the prompt follows the record hotkey's rule (`menubar`): with the
//! window on screen it asks the window which note is open
//! ([`TAKE_NOTES_EVENT`], answered through `commands::meeting_record`); with
//! the window hidden it records into a new note.

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde::Deserialize;
use tauri::{AppHandle, Emitter, Listener, Manager};

use crate::notifications::{self, Action};
use crate::recording::Phase;
use crate::{db, menubar, sessions, AppState};

/// Asks the window which note to record a meeting into.
const TAKE_NOTES_EVENT: &str = "meeting://take-notes";
const TAKE_NOTES_ACTION: &str = "take-notes";

#[derive(Default)]
struct AutoDetect {
    prompts: Mutex<Prompts>,
    /// A prompt accepted while the window was on screen, until it answers.
    accepted: Mutex<Option<Origin>>,
    /// The meeting app behind the take a prompt started, by take id.
    recording: Mutex<Option<(String, Origin)>>,
}

/// Before the monitor starts, whose events land here, and in `setup`, where a
/// click that launched Humla is sure to be heard.
pub(crate) fn install(app: &AppHandle) {
    app.manage(AutoDetect::default());
    let handle = app.clone();
    app.listen_any(notifications::RESPONSE_EVENT, move |event| {
        #[derive(Deserialize)]
        struct Click {
            id: String,
        }
        if let Ok(click) = serde_json::from_str::<Click>(event.payload()) {
            clicked(&handle, &click.id);
        }
    });
}

/// A meeting app took the microphone.
pub(crate) fn started(app: &AppHandle, origin: Origin) {
    if !capture_idle(app) {
        return;
    }
    let Some(state) = app.try_state::<AutoDetect>() else { return };
    let Some(id) = state.prompts.lock().prompt(origin.clone(), Instant::now()) else { return };
    eprintln!("[auto-detect] {} ({}) took the microphone", origin.app_name, origin.app_id);
    let take_notes = Action { id: TAKE_NOTES_ACTION.into(), title: "Take notes".into() };
    notifications::notify(app, &id, "Meeting detected", &origin.app_name, &[take_notes]);
}

/// A meeting app let go of the microphone.
pub(crate) fn stopped(app: &AppHandle, origin: &Origin) {
    let pid = origin.pid;
    release(app, |prompts, now| prompts.release(pid, now));
    let live_take = {
        let app_state = app.state::<AppState>();
        let capture = app_state.recording.lock();
        capture.note_id.as_ref().and(capture.session_id.clone())
    };
    let Some(state) = app.try_state::<AutoDetect>() else { return };
    let mut recording = state.recording.lock();
    match recording.as_ref() {
        Some((take, from)) if live_take.as_ref() == Some(take) => {
            if from.pid == pid {
                eprintln!("[auto-detect] {}, which started this recording, let go of the microphone", from.app_name);
            }
        }
        Some(_) => *recording = None,
        None => {}
    }
}

/// The monitor stopped: no app is known to hold the microphone any longer.
pub(crate) fn monitor_ended(app: &AppHandle) {
    release(app, Prompts::release_all);
}

/// Releases prompts now, and takes back those still released after the grace.
fn release(app: &AppHandle, release: impl FnOnce(&mut Prompts, Instant)) {
    let Some(state) = app.try_state::<AutoDetect>() else { return };
    release(&mut state.prompts.lock(), Instant::now());
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Prompts::GRACE).await;
        let expired = app.state::<AutoDetect>().prompts.lock().expire(Instant::now());
        for id in expired {
            notifications::dismiss(&id);
        }
    });
}

/// Nothing is starting, recording or stopping, from the window or the menu
/// bar, so accepting can start a recording.
fn capture_idle(app: &AppHandle) -> bool {
    let slot_idle = app.state::<AppState>().recording.lock().is_idle();
    slot_idle && menubar::current_phase(app) == Some(Phase::Idle)
}

/// The body and the button both accept.
fn clicked(app: &AppHandle, id: &str) {
    let Some(state) = app.try_state::<AutoDetect>() else { return };
    let Some(origin) = state.prompts.lock().accept(id) else { return };
    if menubar::main_window_visible(app) {
        *state.accepted.lock() = Some(origin);
        let _ = app.emit(TAKE_NOTES_EVENT, ());
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = record(&app, origin, None).await {
            menubar::notify(&app, "Couldn't start recording", &e);
        }
    });
}

/// The window's answer to [`TAKE_NOTES_EVENT`]: `open` is the note on screen.
pub(crate) async fn record_accepted(app: &AppHandle, open: Option<String>) -> Result<db::Note, String> {
    let accepted = app.state::<AutoDetect>().accepted.lock().take();
    let origin = accepted.ok_or("The meeting prompt has expired.")?;
    record(app, origin, open).await
}

async fn record(app: &AppHandle, origin: Origin, open: Option<String>) -> Result<db::Note, String> {
    if !menubar::claim_start(app) {
        return Err("Already recording.".into());
    }
    let note_id = match destination(open.and_then(|id| open_note(app, &id))) {
        Destination::Open(id) => id,
        Destination::New => menubar::new_note(app, &menubar::meeting_note_title(chrono::Local::now()))?,
    };
    menubar::start_recording(app, note_id.clone(), !menubar::main_window_visible(app)).await?;
    let take = app.state::<AppState>().recording.lock().session_id.clone();
    if let Some(take) = take {
        *app.state::<AutoDetect>().recording.lock() = Some((take, origin));
    }
    db::get_note(&app.state::<AppState>().db.lock(), &note_id).map_err(|e| e.to_string())
}

fn open_note(app: &AppHandle, id: &str) -> Option<OpenNote> {
    let note = db::get_note(&app.state::<AppState>().db.lock(), id).ok()?;
    let app_dir = app.path().app_data_dir().ok()?;
    let sessions = sessions::existing_session_count(&sessions::recordings_dir(&app_dir, id));
    Some(OpenNote { id: note.id, sessions, has_transcript: !note.transcript.trim().is_empty() })
}

/// A meeting app holding the microphone, as the monitor reported it.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub(crate) struct Origin {
    pub app_id: String,
    pub app_name: String,
    pub pid: u32,
}

/// The meeting prompts on screen, and when each app last had one.
#[derive(Default)]
pub(crate) struct Prompts {
    shown: HashMap<String, Shown>,
    last_prompted: HashMap<String, Instant>,
}

struct Shown {
    origin: Origin,
    /// The app's processes on the microphone.
    holders: HashSet<u32>,
    /// When the last of them let go.
    released: Option<Instant>,
}

impl Prompts {
    const DEBOUNCE: Duration = Duration::from_secs(60);
    /// How long a prompt outlives its app letting go of the microphone: a
    /// meeting app tests the microphone, lets go, and takes it again to join.
    pub(crate) const GRACE: Duration = Duration::from_secs(60);

    /// The id to post a prompt for `origin` under. `None` when its app has a
    /// prompt already, which now offers `origin`, or had one in the last minute.
    pub(crate) fn prompt(&mut self, origin: Origin, now: Instant) -> Option<String> {
        if let Some(shown) = self.shown.values_mut().find(|s| s.origin.app_id == origin.app_id) {
            shown.holders.insert(origin.pid);
            shown.released = None;
            shown.origin = origin;
            return None;
        }
        if let Some(last) = self.last_prompted.get(&origin.app_id) {
            if now.duration_since(*last) < Self::DEBOUNCE {
                return None;
            }
        }
        self.last_prompted.insert(origin.app_id.clone(), now);
        let id = format!("meeting-detected:{}", uuid::Uuid::new_v4());
        let holders = HashSet::from([origin.pid]);
        self.shown.insert(id.clone(), Shown { origin, holders, released: None });
        Some(id)
    }

    /// The meeting behind prompt `id`, once: a prompt starts one recording.
    pub(crate) fn accept(&mut self, id: &str) -> Option<Origin> {
        self.shown.remove(id).map(|shown| shown.origin)
    }

    /// `pid` let go of the microphone.
    pub(crate) fn release(&mut self, pid: u32, now: Instant) {
        for shown in self.shown.values_mut() {
            if shown.holders.remove(&pid) && shown.holders.is_empty() {
                shown.released = Some(now);
            }
        }
    }

    /// The monitor stopped, so nothing is known to hold the microphone.
    pub(crate) fn release_all(&mut self, now: Instant) {
        for shown in self.shown.values_mut() {
            shown.holders.clear();
            shown.released.get_or_insert(now);
        }
    }

    /// The prompts to take back: their app has been off the microphone for [`Self::GRACE`].
    pub(crate) fn expire(&mut self, now: Instant) -> Vec<String> {
        let gone: Vec<String> = self
            .shown
            .iter()
            .filter(|(_, s)| s.released.is_some_and(|at| now.duration_since(at) >= Self::GRACE))
            .map(|(id, _)| id.clone())
            .collect();
        for id in &gone {
            self.shown.remove(id);
        }
        gone
    }
}

/// The note on screen when a prompt is accepted.
pub(crate) struct OpenNote {
    pub id: String,
    pub sessions: usize,
    pub has_transcript: bool,
}

/// Where an accepted meeting records.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Destination {
    Open(String),
    New,
}

/// Into the open note only while nothing has been recorded into it: someone who
/// made a note and typed the agenda before joining gets the meeting there.
pub(crate) fn destination(open: Option<OpenNote>) -> Destination {
    match open {
        Some(note) if note.sessions == 0 && !note.has_transcript => Destination::Open(note.id),
        _ => Destination::New,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    fn zoom(pid: u32) -> Origin {
        Origin { app_id: "us.zoom.xos".into(), app_name: "Zoom".into(), pid }
    }

    fn secs(n: u64) -> Duration {
        Duration::from_secs(n)
    }

    #[test]
    fn an_app_on_the_microphone_keeps_one_prompt() {
        let mut prompts = Prompts::default();
        let start = Instant::now();
        assert!(prompts.prompt(zoom(100), start).is_some());
        assert!(prompts.prompt(zoom(100), start + secs(30)).is_none());
        assert!(prompts.prompt(zoom(101), start + secs(90)).is_none());
    }

    #[test]
    fn a_flapping_microphone_keeps_its_prompt() {
        let mut prompts = Prompts::default();
        let start = Instant::now();
        let id = prompts.prompt(zoom(100), start).expect("first prompt");
        prompts.release(100, start + secs(5));
        assert!(prompts.prompt(zoom(101), start + secs(10)).is_none());
        assert_eq!(prompts.expire(start + secs(300)), Vec::<String>::new());
        assert_eq!(prompts.accept(&id), Some(zoom(101)));
    }

    #[test]
    fn a_prompt_goes_once_its_app_is_off_the_microphone_for_a_minute() {
        let mut prompts = Prompts::default();
        let start = Instant::now();
        let on_zoom = prompts.prompt(zoom(100), start).expect("zoom prompts");
        let on_chrome = prompts.prompt(chrome(200), start).expect("another app prompts at once");
        prompts.release(100, start + secs(10));
        assert_eq!(prompts.expire(start + secs(69)), Vec::<String>::new());
        assert_eq!(prompts.expire(start + secs(70)), vec![on_zoom.clone()]);
        assert_eq!(prompts.accept(&on_zoom), None);
        assert_eq!(prompts.accept(&on_chrome), Some(chrome(200)));
    }

    #[test]
    fn a_prompt_stays_while_any_of_its_apps_processes_holds_the_microphone() {
        let mut prompts = Prompts::default();
        let start = Instant::now();
        let id = prompts.prompt(zoom(100), start).expect("first prompt");
        assert!(prompts.prompt(zoom(101), start + secs(1)).is_none());
        prompts.release(100, start + secs(2));
        assert_eq!(prompts.expire(start + secs(300)), Vec::<String>::new());
        prompts.release(101, start + secs(300));
        assert_eq!(prompts.expire(start + secs(360)), vec![id]);
    }

    #[test]
    fn a_new_prompt_waits_a_minute_after_the_last() {
        let mut prompts = Prompts::default();
        let start = Instant::now();
        let id = prompts.prompt(zoom(100), start).expect("first prompt");
        assert!(prompts.accept(&id).is_some());
        assert!(prompts.prompt(zoom(100), start + secs(59)).is_none());
        assert!(prompts.prompt(zoom(100), start + secs(61)).is_some());
    }

    #[test]
    fn a_monitor_that_ends_lets_go_of_every_prompt() {
        let mut prompts = Prompts::default();
        let start = Instant::now();
        let on_zoom = prompts.prompt(zoom(100), start).expect("zoom prompts");
        let on_chrome = prompts.prompt(chrome(200), start).expect("chrome prompts");
        prompts.release_all(start + secs(1));
        let mut expired = prompts.expire(start + secs(61));
        expired.sort();
        let mut both = vec![on_zoom, on_chrome];
        both.sort();
        assert_eq!(expired, both);
    }

    fn chrome(pid: u32) -> Origin {
        Origin { app_id: "com.google.Chrome".into(), app_name: "Google Chrome".into(), pid }
    }

    #[test]
    fn accepting_a_prompt_hands_over_its_meeting_once() {
        let mut prompts = Prompts::default();
        let id = prompts.prompt(zoom(100), Instant::now()).expect("first prompt");
        assert_eq!(prompts.accept(&id), Some(zoom(100)));
        assert_eq!(prompts.accept(&id), None);
        assert_eq!(prompts.accept("meeting-detected:someone-else"), None);
    }

    fn open(sessions: usize, has_transcript: bool) -> Option<OpenNote> {
        Some(OpenNote { id: "n-1".into(), sessions, has_transcript })
    }

    #[test]
    fn a_fresh_open_note_takes_the_meeting() {
        assert_eq!(destination(open(0, false)), Destination::Open("n-1".into()));
    }

    #[test]
    fn a_note_already_recorded_into_makes_way_for_a_new_one() {
        assert_eq!(destination(open(1, true)), Destination::New);
        assert_eq!(destination(open(1, false)), Destination::New);
        // A transcript without a local take: synced, imported long ago, or legacy.
        assert_eq!(destination(open(0, true)), Destination::New);
    }

    #[test]
    fn with_no_note_open_the_meeting_gets_a_new_one() {
        assert_eq!(destination(None), Destination::New);
    }
}

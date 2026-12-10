//! What Humla does around a meeting the monitor detected (#83): a prompt to
//! take notes and the recording it starts (#86), then pausing that recording
//! when the meeting ends and offering to summarize it (#87). Any recording,
//! detected or not, pauses when the Mac goes to sleep.
//!
//! Accepting the prompt follows the record hotkey's rule (`menubar`): with the
//! window on screen it asks the window which note is open
//! ([`TAKE_NOTES_EVENT`], answered through `commands::meeting_record`); with
//! the window hidden it records into a new note.

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant, SystemTime};

use parking_lot::Mutex;
use serde::Deserialize;
use tauri::{AppHandle, Emitter, Listener, Manager};

use crate::interface_language::{self, errors::{self, ErrorText}, tr, Text};
use crate::notifications::{self, Action};
use crate::recording::Phase;
use crate::{commands, db, menubar, sessions, AppState};

/// Asks the window which note to record a meeting into.
const TAKE_NOTES_EVENT: &str = "meeting://take-notes";
const TAKE_NOTES_ACTION: &str = "take-notes";
// One live take at a time, so each of these is posted under one id.
const ENDED_ID: &str = "meeting-ended";
const SUMMARIZE_ACTION: &str = "summarize";
const PAUSED_ID: &str = "recording-paused";
const RESUME_ACTION: &str = "resume";

#[derive(Default)]
struct AutoDetect {
    mic: Mutex<MicHolders>,
    prompts: Mutex<Prompts>,
    /// A prompt accepted while the window was on screen, until it answers.
    accepted: Mutex<Option<Origin>>,
    follow: Mutex<Follow>,
    after_save: Mutex<AfterSave>,
}

/// What waits for the live take's stop chain to land on Idle.
#[derive(Default)]
struct AfterSave {
    /// A meeting that began as the take was being saved, to prompt for.
    next: Option<Origin>,
    /// The take's note, to summarize.
    summarize: Option<String>,
    /// The note "Meeting ended" offers to summarize, while it is on screen.
    offered: Option<String>,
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
            action: Option<String>,
        }
        if let Ok(click) = serde_json::from_str::<Click>(event.payload()) {
            clicked(&handle, &click.id, click.action.as_deref());
        }
    });
}

/// A meeting app took the microphone.
pub(crate) fn started(app: &AppHandle, origin: Origin) {
    let Some(state) = app.try_state::<AutoDetect>() else { return };
    state.mic.lock().took(&origin);
    let live = Live::read(app);
    let step = state.follow.lock().app_started(&origin, &live, SystemTime::now());
    if step != FollowStep::Nothing {
        carry_out(app, step);
        return;
    }
    if !capture_idle(app) {
        return;
    }
    let Some(id) = state.prompts.lock().prompt(origin.clone(), Instant::now()) else { return };
    eprintln!("[auto-detect] {} ({}) took the microphone", origin.app_name, origin.app_id);
    let take_notes = Action { id: TAKE_NOTES_ACTION.into(), title: tr(app, Text::TakeNotes).into() };
    notifications::notify_unasked(app, &id, tr(app, Text::MeetingDetected), &origin.app_name, &[take_notes]);
}

/// A meeting app let go of the microphone.
pub(crate) fn stopped(app: &AppHandle, origin: &Origin) {
    let pid = origin.pid;
    let Some(state) = app.try_state::<AutoDetect>() else { return };
    state.mic.lock().let_go(pid);
    release(app, |prompts, now| prompts.release(pid, now));
    state.after_save.lock().next.take_if(|next| next.pid == pid);
    let live = Live::read(app);
    let step = state.follow.lock().app_stopped(origin, &live);
    carry_out(app, step);
}

/// The monitor stopped: no app is known to hold the microphone any longer.
pub(crate) fn monitor_ended(app: &AppHandle) {
    if let Some(state) = app.try_state::<AutoDetect>() {
        state.mic.lock().clear();
    }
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

/// The Mac is going to sleep: pause the live take, and offer to resume it
/// without raising macOS's prompt, since nobody asked to hear about this.
pub(crate) fn slept(app: &AppHandle) {
    let live = Live::read(app);
    if live.take.is_none() || live.paused {
        return;
    }
    let Some(state) = app.try_state::<AutoDetect>() else { return };
    let step = state.follow.lock().slept(&live, SystemTime::now());
    if step != FollowStep::Nothing {
        carry_out(app, step);
        return;
    }
    if let Err(e) = commands::recording_pause(app.state()) {
        eprintln!("[auto-detect] couldn't pause for sleep: {}", errors::unmark(&e).0);
        state.follow.lock().recording(&live);
        return;
    }
    let locale = interface_language::for_app(app);
    let resume = Action { id: RESUME_ACTION.into(), title: Text::Resume.get(locale).into() };
    let (title, body) = (Text::RecordingPaused.get(locale), Text::MacWentToSleep.get(locale));
    notifications::notify_unasked(app, PAUSED_ID, title, body, &[resume]);
}

/// Follows the live capture's phases: a capture under way takes back the
/// meeting prompts, the take recording again takes back the pause
/// notifications, and its stop chain landing on Idle runs what waited for it.
pub(crate) fn on_phase(app: &AppHandle, phase: Phase) {
    let Some(state) = app.try_state::<AutoDetect>() else { return };
    if phase != Phase::Idle {
        let withdrawn = state.prompts.lock().withdraw_all();
        for id in withdrawn {
            notifications::dismiss(&id);
        }
    }
    match phase {
        Phase::Recording => {
            let live = Live::read(app);
            state.follow.lock().recording(&live);
            state.after_save.lock().offered = None;
        }
        Phase::Idle if app.state::<AppState>().recording.lock().is_idle() => {
            let after = std::mem::take(&mut *state.after_save.lock());
            if let Some(note_id) = after.summarize {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = commands::summarize_note(app.clone(), note_id).await {
                        menubar::notify(&app, tr(&app, Text::CouldntSummarize), &e);
                    }
                });
            }
            if let Some(origin) = after.next {
                started(app, origin);
            }
        }
        _ => return,
    }
    notifications::dismiss(ENDED_ID);
    notifications::dismiss(PAUSED_ID);
}

fn carry_out(app: &AppHandle, step: FollowStep) {
    match step {
        FollowStep::Nothing => {}
        FollowStep::PauseLater(leaving) => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Follow::LEAVE).await;
                let live = Live::read(&app);
                let step = app.state::<AutoDetect>().follow.lock().pause_due(leaving, &live, SystemTime::now());
                carry_out(&app, step);
            });
        }
        FollowStep::Pause => {
            if let Err(e) = commands::recording_pause(app.state()) {
                eprintln!("[auto-detect] couldn't pause the ended meeting: {}", errors::unmark(&e).0);
                let live = Live::read(app);
                app.state::<AutoDetect>().follow.lock().recording(&live);
                return;
            }
            eprintln!("[auto-detect] the meeting ended; recording paused");
            let note_id = app.state::<AppState>().recording.lock().note_id.clone();
            app.state::<AutoDetect>().after_save.lock().offered = note_id;
            let locale = interface_language::for_app(app);
            let summarize = Action { id: SUMMARIZE_ACTION.into(), title: Text::Summarize.get(locale).into() };
            let (title, body) = (Text::MeetingEnded.get(locale), Text::RecordingPaused.get(locale));
            notifications::notify_unasked(app, ENDED_ID, title, body, &[summarize]);
        }
        FollowStep::Resume => {
            eprintln!("[auto-detect] the meeting app is back; resuming");
            if let Err(e) = commands::recording_resume(app.state()) {
                eprintln!("[auto-detect] couldn't resume: {}", errors::unmark(&e).0);
            }
        }
        FollowStep::Finish(next) => {
            eprintln!("[auto-detect] {} began another meeting; saving this one", next.app_name);
            app.state::<AutoDetect>().after_save.lock().next = Some(next);
            finish(app);
        }
    }
}

/// Saves the live take; what was to follow it is dropped if it can't be.
fn finish(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = commands::recording_stop(app.clone(), app.state()).await {
            *app.state::<AutoDetect>().after_save.lock() = AfterSave::default();
            menubar::notify(&app, tr(&app, Text::CouldntStopRecording), &e);
        }
    });
}

/// Nothing is starting, recording or stopping, from the window or the menu
/// bar, so accepting can start a recording.
fn capture_idle(app: &AppHandle) -> bool {
    let slot_idle = app.state::<AppState>().recording.lock().is_idle();
    slot_idle && menubar::current_phase(app) == Some(Phase::Idle)
}

fn clicked(app: &AppHandle, id: &str, action: Option<&str>) {
    match (id, action) {
        (ENDED_ID, Some(SUMMARIZE_ACTION)) => summarize(app),
        (PAUSED_ID, Some(RESUME_ACTION)) => resume(app),
        // Summarizing ends the meeting and starts paid inference: only the button does.
        (ENDED_ID | PAUSED_ID, _) => menubar::show_main_window(app),
        _ => take_notes(app, id),
    }
}

/// Saves the live take, or lets a stop already under way finish, then
/// summarizes the note "Meeting ended" offered.
fn summarize(app: &AppHandle) {
    let state = app.state::<AutoDetect>();
    {
        let mut after = state.after_save.lock();
        let Some(note_id) = after.offered.clone() else { return };
        after.summarize = Some(note_id);
    }
    if Live::read(app).take.is_some() {
        finish(app);
    }
}

fn resume(app: &AppHandle) {
    let live = Live::read(app);
    if live.take.is_none() || !live.paused {
        return;
    }
    if let Err(e) = commands::recording_resume(app.state()) {
        menubar::notify(app, tr(app, Text::CouldntResumeRecording), &e);
    }
}

/// The body and the button both accept.
fn take_notes(app: &AppHandle, id: &str) {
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
            menubar::notify(&app, tr(&app, Text::CouldntStartRecording), &e);
        }
    });
}

/// The window's answer to [`TAKE_NOTES_EVENT`]: `open` is the note on screen.
pub(crate) async fn record_accepted(app: &AppHandle, open: Option<String>) -> Result<db::Note, String> {
    let accepted = app.state::<AutoDetect>().accepted.lock().take();
    let origin = accepted.ok_or_else(|| ErrorText::MeetingPromptExpired.get(interface_language::for_app(app)).to_string())?;
    record(app, origin, open).await
}

async fn record(app: &AppHandle, origin: Origin, open: Option<String>) -> Result<db::Note, String> {
    if !menubar::claim_start(app) {
        return Err(ErrorText::AlreadyRecording.get(interface_language::for_app(app)).into());
    }
    let note_id = match destination(open.and_then(|id| open_note(app, &id))) {
        Destination::Open(id) => id,
        Destination::New => menubar::new_note(app, &menubar::meeting_note_title(chrono::Local::now()))?,
    };
    menubar::start_recording(app, note_id.clone(), !menubar::main_window_visible(app)).await?;
    let take = app.state::<AppState>().recording.lock().session_id.clone();
    if let Some(take) = take {
        let state = app.state::<AutoDetect>();
        let on_mic = state.mic.lock().app_on_mic(origin);
        state.follow.lock().start(take, on_mic);
    }
    let state = app.state::<AppState>();
    let conn = state.db.lock();
    db::get_note(&conn, &note_id).map_err(crate::commands::conn_command_err(&conn))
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

/// A meeting app on the microphone: the process that last took it, and every
/// one of the app's processes holding it.
#[derive(Clone, Debug)]
pub(crate) struct AppOnMic {
    origin: Origin,
    holders: HashSet<u32>,
}

impl AppOnMic {
    fn new(origin: Origin) -> AppOnMic {
        AppOnMic { holders: HashSet::from([origin.pid]), origin }
    }

    fn is_app_of(&self, origin: &Origin) -> bool {
        self.origin.app_id == origin.app_id
    }

    /// `origin`, one of this app's processes, took the microphone.
    fn took(&mut self, origin: Origin) {
        self.holders.insert(origin.pid);
        self.origin = origin;
    }

    /// `pid` let go; true when that leaves none of the app's processes on the microphone.
    fn let_go(&mut self, pid: u32) -> bool {
        self.holders.remove(&pid) && self.holders.is_empty()
    }

    fn let_go_all(&mut self) {
        self.holders.clear();
    }
}

/// The meeting apps' processes on the microphone, as the monitor reported them.
#[derive(Default)]
pub(crate) struct MicHolders(HashMap<u32, String>);

impl MicHolders {
    pub(crate) fn took(&mut self, origin: &Origin) {
        self.0.insert(origin.pid, origin.app_id.clone());
    }

    pub(crate) fn let_go(&mut self, pid: u32) {
        self.0.remove(&pid);
    }

    pub(crate) fn clear(&mut self) {
        self.0.clear();
    }

    /// `origin`'s app with every one of its processes on the microphone now.
    fn app_on_mic(&self, origin: Origin) -> AppOnMic {
        let holders = self.0.iter().filter(|(_, app)| **app == origin.app_id).map(|(pid, _)| *pid).collect();
        AppOnMic { origin, holders }
    }
}

/// The meeting prompts on screen, and when each app last had one.
#[derive(Default)]
pub(crate) struct Prompts {
    shown: HashMap<String, Shown>,
    last_prompted: HashMap<String, Instant>,
}

struct Shown {
    on_mic: AppOnMic,
    /// When the last of the app's processes let go.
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
        if let Some(shown) = self.shown.values_mut().find(|s| s.on_mic.is_app_of(&origin)) {
            shown.on_mic.took(origin);
            shown.released = None;
            return None;
        }
        if let Some(last) = self.last_prompted.get(&origin.app_id) {
            if now.duration_since(*last) < Self::DEBOUNCE {
                return None;
            }
        }
        self.last_prompted.insert(origin.app_id.clone(), now);
        let id = format!("meeting-detected:{}", uuid::Uuid::new_v4());
        self.shown.insert(id.clone(), Shown { on_mic: AppOnMic::new(origin), released: None });
        Some(id)
    }

    /// The app behind prompt `id`, once: a prompt starts one recording.
    pub(crate) fn accept(&mut self, id: &str) -> Option<Origin> {
        self.shown.remove(id).map(|shown| shown.on_mic.origin)
    }

    /// Every prompt on screen, to take back.
    pub(crate) fn withdraw_all(&mut self) -> Vec<String> {
        self.shown.drain().map(|(id, _)| id).collect()
    }

    /// `pid` let go of the microphone.
    pub(crate) fn release(&mut self, pid: u32, now: Instant) {
        for shown in self.shown.values_mut() {
            if shown.on_mic.let_go(pid) {
                shown.released = Some(now);
            }
        }
    }

    /// The monitor stopped, so nothing is known to hold the microphone.
    pub(crate) fn release_all(&mut self, now: Instant) {
        for shown in self.shown.values_mut() {
            shown.on_mic.let_go_all();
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

/// The live take, as the capture slot and the menu bar hold it.
pub(crate) struct Live {
    pub take: Option<String>,
    pub paused: bool,
}

impl Live {
    fn read(app: &AppHandle) -> Live {
        let take = app.state::<AppState>().recording.lock().live_take().map(str::to_owned);
        Live { take, paused: menubar::current_phase(app) == Some(Phase::Paused) }
    }
}

/// The meeting behind the take a prompt started, for as long as that take is live.
#[derive(Default)]
pub(crate) struct Follow(Option<Followed>);

struct Followed {
    take: String,
    on_mic: AppOnMic,
    /// Another meeting app on the microphone meanwhile, the meeting that comes next.
    other: Option<AppOnMic>,
    stage: Stage,
    /// How many times its app has let go, so a pause it came back before is void.
    leavings: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Stage {
    InMeeting,
    /// Its app let go of the microphone; the take pauses unless it comes back.
    Leaving(u64),
    /// Paused: by Humla at that time, because the meeting ended or the Mac
    /// slept, or by the user (`None`), theirs to resume.
    Paused(Option<SystemTime>),
}

/// What to do with the followed take.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum FollowStep {
    Nothing,
    /// Ask [`Follow::pause_due`] again after [`Follow::LEAVE`].
    PauseLater(u64),
    /// Pause, and offer to summarize.
    Pause,
    Resume,
    /// Save the take, and prompt for the meeting `Origin` began once it is saved.
    Finish(Origin),
}

impl Follow {
    /// How long the take records on after its app lets go. Meeting apps mute
    /// in software and keep the microphone, so leaving or a device switch is
    /// what lets go.
    pub(crate) const LEAVE: Duration = Duration::from_secs(3);
    /// How long after Humla paused it the same app taking the microphone again
    /// resumes the take, rather than counting as a new meeting. Wall-clock, as
    /// `Instant` stands still while the Mac sleeps.
    const REJOIN: Duration = Duration::from_secs(5 * 60);

    pub(crate) fn start(&mut self, take: String, on_mic: AppOnMic) {
        self.0 = Some(Followed { take, on_mic, other: None, stage: Stage::InMeeting, leavings: 0 });
    }

    /// The followed take while it is the live one; forgotten once it isn't.
    fn live_or_forget(&mut self, live: &Live) -> Option<&mut Followed> {
        if self.0.as_ref().is_some_and(|f| live.take.as_ref() != Some(&f.take)) {
            self.0 = None;
        }
        self.0.as_mut()
    }

    pub(crate) fn app_started(&mut self, origin: &Origin, live: &Live, now: SystemTime) -> FollowStep {
        let Some(followed) = self.live_or_forget(live) else { return FollowStep::Nothing };
        let same_app = followed.on_mic.is_app_of(origin);
        if same_app {
            followed.on_mic.took(origin.clone());
        }
        match (followed.stage, same_app) {
            (Stage::InMeeting, true) => FollowStep::Nothing,
            (Stage::InMeeting, false) => {
                match &mut followed.other {
                    Some(other) if other.is_app_of(origin) => other.took(origin.clone()),
                    other => *other = Some(AppOnMic::new(origin.clone())),
                }
                FollowStep::Nothing
            }
            (Stage::Leaving(_) | Stage::Paused(None), true) => {
                followed.stage = Stage::InMeeting;
                FollowStep::Nothing
            }
            (Stage::Paused(Some(at)), true) if now.duration_since(at).is_ok_and(|d| d < Self::REJOIN) => {
                followed.stage = Stage::InMeeting;
                FollowStep::Resume
            }
            _ => {
                self.0 = None;
                FollowStep::Finish(origin.clone())
            }
        }
    }

    pub(crate) fn app_stopped(&mut self, origin: &Origin, live: &Live) -> FollowStep {
        let Some(followed) = self.live_or_forget(live) else { return FollowStep::Nothing };
        if !followed.on_mic.is_app_of(origin) {
            followed.other.take_if(|other| other.is_app_of(origin) && other.let_go(origin.pid));
            return FollowStep::Nothing;
        }
        if !followed.on_mic.let_go(origin.pid) || followed.stage != Stage::InMeeting {
            return FollowStep::Nothing;
        }
        followed.leavings += 1;
        followed.stage = Stage::Leaving(followed.leavings);
        FollowStep::PauseLater(followed.leavings)
    }

    /// The wait [`FollowStep::PauseLater`] asked for is over.
    pub(crate) fn pause_due(&mut self, leaving: u64, live: &Live, now: SystemTime) -> FollowStep {
        let Some(followed) = self.live_or_forget(live) else { return FollowStep::Nothing };
        if followed.stage != Stage::Leaving(leaving) {
            return FollowStep::Nothing;
        }
        if let Some(other) = followed.other.take() {
            self.0 = None;
            return FollowStep::Finish(other.origin);
        }
        if live.paused {
            followed.stage = Stage::Paused(None);
            return FollowStep::Nothing;
        }
        followed.stage = Stage::Paused(Some(now));
        FollowStep::Pause
    }

    /// Humla is pausing the live take for sleep. A meeting its app had just
    /// left has ended, so that pause is [`FollowStep::Pause`].
    pub(crate) fn slept(&mut self, live: &Live, now: SystemTime) -> FollowStep {
        let Some(followed) = self.live_or_forget(live) else { return FollowStep::Nothing };
        let ended = matches!(followed.stage, Stage::Leaving(_));
        followed.stage = Stage::Paused(Some(now));
        if ended { FollowStep::Pause } else { FollowStep::Nothing }
    }

    /// The live take is recording: resumed by anyone, or never paused at all.
    pub(crate) fn recording(&mut self, live: &Live) {
        if let Some(followed) = self.live_or_forget(live) {
            if matches!(followed.stage, Stage::Paused(_)) {
                followed.stage = Stage::InMeeting;
            }
        }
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
    use std::time::{Duration, Instant, SystemTime};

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
    fn prompts_are_taken_back_once_a_recording_starts_another_way() {
        let mut prompts = Prompts::default();
        let start = Instant::now();
        let on_zoom = prompts.prompt(zoom(100), start).expect("zoom prompts");
        let on_chrome = prompts.prompt(chrome(200), start).expect("chrome prompts");
        let mut withdrawn = prompts.withdraw_all();
        withdrawn.sort();
        let mut both = vec![on_zoom.clone(), on_chrome];
        both.sort();
        assert_eq!(withdrawn, both);
        assert_eq!(prompts.accept(&on_zoom), None);
        assert!(prompts.prompt(zoom(100), start + secs(5)).is_none());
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
        assert!(prompts.accept(&id).is_none());
        assert!(prompts.accept("meeting-detected:someone-else").is_none());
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

    fn recording(take: &str) -> Live {
        Live { take: Some(take.into()), paused: false }
    }

    fn paused(take: &str) -> Live {
        Live { take: Some(take.into()), paused: true }
    }

    fn nothing_live() -> Live {
        Live { take: None, paused: false }
    }

    fn following_zoom() -> Follow {
        let mut follow = Follow::default();
        follow.start("t1".into(), AppOnMic::new(zoom(100)));
        follow
    }

    fn leaving(follow: &mut Follow, live: &Live) -> u64 {
        match follow.app_stopped(&zoom(100), live) {
            FollowStep::PauseLater(leaving) => leaving,
            step => panic!("expected a pause to wait, got {step:?}"),
        }
    }

    /// Zoom let go, and the take paused at `at`.
    fn ended(follow: &mut Follow, at: SystemTime) {
        let leaving = leaving(follow, &recording("t1"));
        assert_eq!(follow.pause_due(leaving, &recording("t1"), at), FollowStep::Pause);
    }

    #[test]
    fn a_take_follows_its_app_on_the_microphone_as_it_is_once_recording() {
        let mut mic = MicHolders::default();
        mic.took(&zoom(100));
        mic.took(&chrome(200));
        // Accepted while 100 held it; 101 took over as the take started.
        mic.let_go(100);
        mic.took(&zoom(101));
        let mut follow = Follow::default();
        follow.start("t1".into(), mic.app_on_mic(zoom(100)));
        assert_eq!(follow.app_stopped(&zoom(101), &recording("t1")), FollowStep::PauseLater(1));
    }

    #[test]
    fn a_take_whose_app_let_go_before_it_began_waits_for_the_app() {
        let mic = MicHolders::default();
        let mut follow = Follow::default();
        follow.start("t1".into(), mic.app_on_mic(zoom(100)));
        assert_eq!(follow.app_started(&zoom(102), &recording("t1"), SystemTime::now()), FollowStep::Nothing);
        assert_eq!(follow.app_stopped(&zoom(102), &recording("t1")), FollowStep::PauseLater(1));
    }

    #[test]
    fn the_take_pauses_a_moment_after_its_app_lets_go() {
        let mut follow = following_zoom();
        let leaving = leaving(&mut follow, &recording("t1"));
        assert_eq!(follow.pause_due(leaving, &recording("t1"), SystemTime::now()), FollowStep::Pause);
    }

    #[test]
    fn the_app_back_within_the_moment_calls_the_pause_off() {
        let mut follow = following_zoom();
        let leaving = leaving(&mut follow, &recording("t1"));
        assert_eq!(follow.app_started(&zoom(100), &recording("t1"), SystemTime::now()), FollowStep::Nothing);
        assert_eq!(follow.pause_due(leaving, &recording("t1"), SystemTime::now()), FollowStep::Nothing);
    }

    #[test]
    fn the_app_back_after_the_pause_resumes_the_take() {
        let mut follow = following_zoom();
        let at = SystemTime::now();
        ended(&mut follow, at);
        assert_eq!(follow.app_started(&zoom(100), &paused("t1"), at + secs(60)), FollowStep::Resume);
    }

    #[test]
    fn the_app_back_five_minutes_on_is_a_new_meeting() {
        let mut follow = following_zoom();
        let at = SystemTime::now();
        ended(&mut follow, at);
        assert_eq!(follow.app_started(&zoom(300), &paused("t1"), at + secs(300)), FollowStep::Finish(zoom(300)));
    }

    #[test]
    fn another_meeting_app_after_the_pause_saves_the_take_and_is_prompted_for() {
        let mut follow = following_zoom();
        let at = SystemTime::now();
        ended(&mut follow, at);
        assert_eq!(follow.app_started(&chrome(200), &paused("t1"), at + secs(10)), FollowStep::Finish(chrome(200)));
        assert_eq!(follow.app_started(&zoom(100), &paused("t1"), at + secs(20)), FollowStep::Nothing);
    }

    #[test]
    fn another_meeting_app_in_the_moment_before_the_pause_saves_the_take() {
        let mut follow = following_zoom();
        leaving(&mut follow, &recording("t1"));
        assert_eq!(follow.app_started(&chrome(200), &recording("t1"), SystemTime::now()), FollowStep::Finish(chrome(200)));
    }

    #[test]
    fn another_meeting_app_joined_before_this_one_ends_is_prompted_for_once_it_does() {
        let mut follow = following_zoom();
        assert_eq!(follow.app_started(&chrome(200), &recording("t1"), SystemTime::now()), FollowStep::Nothing);
        let leaving = leaving(&mut follow, &recording("t1"));
        assert_eq!(follow.pause_due(leaving, &recording("t1"), SystemTime::now()), FollowStep::Finish(chrome(200)));
    }

    #[test]
    fn another_meeting_app_that_came_and_went_changes_nothing() {
        let mut follow = following_zoom();
        assert_eq!(follow.app_started(&chrome(200), &recording("t1"), SystemTime::now()), FollowStep::Nothing);
        assert_eq!(follow.app_stopped(&chrome(200), &recording("t1")), FollowStep::Nothing);
        let leaving = leaving(&mut follow, &recording("t1"));
        assert_eq!(follow.pause_due(leaving, &recording("t1"), SystemTime::now()), FollowStep::Pause);
    }

    #[test]
    fn a_take_stopped_by_hand_is_never_paused_later() {
        let mut follow = following_zoom();
        assert_eq!(follow.app_stopped(&zoom(100), &nothing_live()), FollowStep::Nothing);
        assert_eq!(follow.app_started(&zoom(100), &recording("t2"), SystemTime::now()), FollowStep::Nothing);
        assert_eq!(follow.app_stopped(&zoom(100), &recording("t2")), FollowStep::Nothing);
    }

    #[test]
    fn a_take_stopped_while_the_pause_waits_is_never_paused() {
        let mut follow = following_zoom();
        let leaving = leaving(&mut follow, &recording("t1"));
        assert_eq!(follow.pause_due(leaving, &nothing_live(), SystemTime::now()), FollowStep::Nothing);
    }

    #[test]
    fn a_take_the_user_paused_is_theirs_to_resume() {
        let mut follow = following_zoom();
        let leaving = leaving(&mut follow, &paused("t1"));
        assert_eq!(follow.pause_due(leaving, &paused("t1"), SystemTime::now()), FollowStep::Nothing);
        assert_eq!(follow.app_started(&zoom(100), &paused("t1"), SystemTime::now()), FollowStep::Nothing);
    }

    #[test]
    fn a_take_the_user_paused_is_saved_when_another_meeting_begins() {
        let mut follow = following_zoom();
        let leaving = leaving(&mut follow, &paused("t1"));
        follow.pause_due(leaving, &paused("t1"), SystemTime::now());
        assert_eq!(follow.app_started(&chrome(200), &paused("t1"), SystemTime::now()), FollowStep::Finish(chrome(200)));
    }

    #[test]
    fn the_meeting_ends_only_once_every_one_of_its_processes_lets_go() {
        let mut follow = following_zoom();
        assert_eq!(follow.app_started(&zoom(101), &recording("t1"), SystemTime::now()), FollowStep::Nothing);
        assert_eq!(follow.app_stopped(&zoom(100), &recording("t1")), FollowStep::Nothing);
        assert!(matches!(follow.app_stopped(&zoom(101), &recording("t1")), FollowStep::PauseLater(_)));
    }

    #[test]
    fn the_app_back_after_sleep_resumes_the_take() {
        let mut follow = following_zoom();
        let at = SystemTime::now();
        assert_eq!(follow.slept(&recording("t1"), at), FollowStep::Nothing);
        assert_eq!(follow.app_started(&zoom(100), &paused("t1"), at + secs(120)), FollowStep::Resume);
    }

    #[test]
    fn hours_asleep_count_against_the_five_minutes() {
        let mut follow = following_zoom();
        let at = SystemTime::now();
        follow.slept(&recording("t1"), at);
        assert_eq!(follow.app_started(&zoom(300), &paused("t1"), at + secs(4 * 3600)), FollowStep::Finish(zoom(300)));
    }

    #[test]
    fn a_meeting_left_just_before_the_lid_closes_has_ended() {
        let mut follow = following_zoom();
        let leaving = leaving(&mut follow, &recording("t1"));
        assert_eq!(follow.slept(&recording("t1"), SystemTime::now()), FollowStep::Pause);
        assert_eq!(follow.pause_due(leaving, &paused("t1"), SystemTime::now()), FollowStep::Nothing);
    }

    #[test]
    fn a_take_humla_failed_to_pause_is_followed_as_recording() {
        let mut follow = following_zoom();
        let at = SystemTime::now();
        ended(&mut follow, at);
        follow.recording(&recording("t1"));
        assert_eq!(follow.app_started(&chrome(200), &recording("t1"), at + secs(10)), FollowStep::Nothing);
    }
}

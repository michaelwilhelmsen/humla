//! What Humla does around a meeting: a prompt to take notes in one the monitor
//! detected (#83) and the recording it starts (#86), then pausing that
//! recording when the meeting ends and offering to summarize it (#87). Any
//! recording, detected or not, pauses when the Mac goes to sleep. A meeting on
//! the calendar (#298) is recorded and followed here too; its banner is
//! `calendar`'s.
//!
//! Accepting either prompt follows the record hotkey's rule (`menubar`): with
//! the window on screen it asks the window which note is open
//! ([`TAKE_NOTES_EVENT`], answered through `commands::meeting_record`); with
//! the window hidden it records into the event's note or a new one.

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde::Deserialize;
use tauri::{AppHandle, Emitter, Listener, Manager};

use crate::calendar::{self, Call, Meeting, Overdue, Slot};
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
    accepted: Mutex<Option<Accepted>>,
    follow: Mutex<Follow>,
    after_save: Mutex<AfterSave>,
}

/// What an accepted prompt records.
enum Accepted {
    /// The call its app is in.
    Call(Origin),
    /// A meeting on the calendar.
    Meeting(Meeting),
}

/// What waits for the live take's stop chain to land on Idle.
#[derive(Default)]
struct AfterSave {
    /// A meeting that began as the take was being saved, to prompt for.
    next: Option<Origin>,
    /// A meeting whose banner was pressed meanwhile, to record.
    record: Option<Meeting>,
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

/// A meeting app took the microphone, or had it `already` as the monitor started.
pub(crate) fn started(app: &AppHandle, origin: Origin, already: bool) {
    let Some(state) = app.try_state::<AutoDetect>() else { return };
    let now = db::now_ms();
    let own = meeting_of_call(app, &origin);
    let call = Call { is_older: already, ..Call::begun(now) };
    let next = calendar::meeting_of_call(app, &call);
    let is_next = is_next(own.as_ref(), next.as_ref(), now);
    let is_new = state.mic.lock().took(&origin, call, is_next);
    let meeting = if is_new { next } else { own };
    let live = Live::read(app);
    let step = state.follow.lock().app_started(&origin, meeting.as_ref(), is_new, &live, now);
    if step == FollowStep::Nothing {
        prompt(app, origin, is_new);
    } else {
        carry_out(app, step);
    }
    // The calendar's banner gives way to a prompt for the same meeting.
    calendar::look_again(app);
}

/// Prompts for the call `origin` is in, unless its app has a prompt for that
/// one already or something is recording.
fn prompt(app: &AppHandle, origin: Origin, is_new: bool) {
    if !capture_idle(app) {
        return;
    }
    let state = app.state::<AutoDetect>();
    let earlier = is_new.then(|| state.prompts.lock().take_back(&origin)).flatten();
    if let Some(id) = earlier {
        notifications::dismiss(app, &id);
    }
    let Some(id) = state.prompts.lock().prompt(origin.clone(), Instant::now()) else { return };
    eprintln!("[auto-detect] {} ({}) took the microphone", origin.app_name, origin.app_id);
    let title = tr(app, Text::MeetingDetected);
    notifications::notify_unasked(app, &id, title, &origin.app_name, &[take_notes_action(app)]);
}

pub(crate) fn take_notes_action(app: &AppHandle) -> Action {
    Action { id: TAKE_NOTES_ACTION.into(), title: tr(app, Text::TakeNotes).into() }
}

/// The meeting on the calendar that `origin`'s latest call belongs to.
fn meeting_of_call(app: &AppHandle, origin: &Origin) -> Option<Meeting> {
    let call = app.state::<AutoDetect>().mic.lock().call(origin)?;
    calendar::meeting_of_call(app, &call)
}

/// The calls a prompt is up for.
pub(crate) fn prompted_calls(app: &AppHandle) -> Vec<Call> {
    let Some(state) = app.try_state::<AutoDetect>() else { return Vec::new() };
    let apps: Vec<Origin> = state.prompts.lock().apps().cloned().collect();
    let mic = state.mic.lock();
    apps.iter().filter_map(|origin| mic.call(origin)).collect()
}

/// What the live recording leaves room for, and the meeting it is of.
pub(crate) fn live_recording(app: &AppHandle) -> (Slot, Option<Meeting>) {
    if capture_idle(app) {
        return (Slot::Free, None);
    }
    let live = Live::read(app);
    match app.try_state::<AutoDetect>() {
        Some(state) if live.take.is_some() => {
            let follow = state.follow.lock();
            (follow.slot(&live), follow.meeting(&live).cloned())
        }
        _ => (Slot::Taken, None),
    }
}

/// The live recording, if its meeting is past its scheduled end at `now`.
pub(crate) fn overdue(app: &AppHandle, now: i64) -> Option<Overdue> {
    let state = app.try_state::<AutoDetect>()?;
    let live = Live::read(app);
    let note_id = app.state::<AppState>().recording.lock().note_id.clone()?;
    let follow = state.follow.lock();
    let meeting = follow.overdue(&live, now)?;
    Some(Overdue { take: live.take?, note_id, title: meeting.title.clone(), ends_at: meeting.ends_at })
}

/// When the live recording's meeting is due to end, if no app says when it does.
pub(crate) fn scheduled_end(app: &AppHandle) -> Option<i64> {
    let live = Live::read(app);
    app.try_state::<AutoDetect>()?.follow.lock().scheduled_end(&live)
}

/// The calendar was read again, and has `meetings`.
pub(crate) fn update_meeting(app: &AppHandle, meetings: &[Meeting]) {
    if let Some(state) = app.try_state::<AutoDetect>() {
        let latest = |own: &Meeting| meetings.iter().find(|m| m.is(own)).cloned();
        state.follow.lock().update(latest);
    }
}

/// A meeting app let go of the microphone.
pub(crate) fn stopped(app: &AppHandle, origin: &Origin) {
    let (pid, now) = (origin.pid, db::now_ms());
    let Some(state) = app.try_state::<AutoDetect>() else { return };
    state.mic.lock().let_go(pid, now);
    release(app, |prompts, now| prompts.release(pid, now));
    state.after_save.lock().next.take_if(|next| next.pid == pid);
    let live = Live::read(app);
    let step = state.follow.lock().app_stopped(origin, &live, now);
    carry_out(app, step);
    calendar::look_again(app);
}

/// The monitor stopped: no app is known to hold the microphone any longer.
pub(crate) fn monitor_ended(app: &AppHandle) {
    if let Some(state) = app.try_state::<AutoDetect>() {
        state.mic.lock().clear(db::now_ms());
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
        for id in &expired {
            notifications::dismiss(&app, id);
        }
        if !expired.is_empty() {
            calendar::look_again(&app);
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
    let step = state.follow.lock().slept(&live, db::now_ms());
    if step != FollowStep::Nothing {
        carry_out(app, step);
        return;
    }
    if let Err(e) = commands::recording_pause(app.state()) {
        eprintln!("[auto-detect] couldn't pause for sleep: {}", errors::unmark(&e).0);
        state.follow.lock().recording(&live, db::now_ms());
        return;
    }
    offer_to_resume(app);
}

/// Asks about the take that sleep paused, again if it has been asked before.
fn offer_to_resume(app: &AppHandle) {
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
    let calls = prompted_calls(app);
    if phase != Phase::Idle {
        let withdrawn = state.prompts.lock().withdraw_all();
        for id in withdrawn {
            notifications::dismiss(app, &id);
        }
    }
    match phase {
        Phase::Starting => calendar::withdraw_banners(app, &calls),
        Phase::Recording => {
            let live = Live::read(app);
            state.follow.lock().recording(&live, db::now_ms());
            follow_meeting_of_note(app);
            {
                let mut after = state.after_save.lock();
                after.offered = None;
                after.record = None;
            }
            dismiss_pause_notices(app);
        }
        Phase::Idle if app.state::<AppState>().recording.lock().is_idle() => {
            carry_on(app);
            dismiss_pause_notices(app);
        }
        _ => {}
    }
    calendar::look_again(app);
}

fn dismiss_pause_notices(app: &AppHandle) {
    notifications::dismiss(app, ENDED_ID);
    notifications::dismiss(app, PAUSED_ID);
}

/// Runs what waited for the live take to be saved.
fn carry_on(app: &AppHandle) {
    let after = std::mem::take(&mut *app.state::<AutoDetect>().after_save.lock());
    if let Some(note_id) = after.summarize {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(e) = commands::summarize_note(app.clone(), note_id).await {
                menubar::notify(&app, tr(&app, Text::CouldntSummarize), &e);
            }
        });
    }
    match (after.record, after.next) {
        // Saving takes a while, and nobody asked for what comes after the meeting.
        (Some(meeting), _) if meeting.ends_at > db::now_ms() => accept(app, Accepted::Meeting(meeting)),
        (_, Some(origin)) => prompt(app, origin, true),
        _ => {}
    }
}

/// A recording no prompt started can still be of a meeting on the calendar:
/// the user opened its note and pressed record there.
pub(crate) fn follow_meeting_of_note(app: &AppHandle) {
    let Some(state) = app.try_state::<AutoDetect>() else { return };
    let live = Live::read(app);
    if live.take.is_none() || state.follow.lock().is_following(&live) {
        return;
    }
    let Some(note_id) = app.state::<AppState>().recording.lock().note_id.clone() else { return };
    if let Some(meeting) = calendar::meeting_of_note(app, &note_id) {
        follow_meeting(app, live.take, meeting);
    }
}

fn follow_meeting(app: &AppHandle, take: Option<String>, meeting: Meeting) {
    let Some(take) = take else { return };
    let state = app.state::<AutoDetect>();
    calendar::recorded(app, Some(&meeting));
    let call = state.mic.lock().on_call_of(&meeting);
    state.follow.lock().start_meeting(take, meeting, call);
}

fn carry_out(app: &AppHandle, step: FollowStep) {
    match step {
        FollowStep::Nothing => {}
        FollowStep::PauseLater(leaving) => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Follow::LEAVE).await;
                let live = Live::read(&app);
                let step = app.state::<AutoDetect>().follow.lock().pause_due(leaving, &live, db::now_ms());
                carry_out(&app, step);
                calendar::look_again(&app);
            });
        }
        FollowStep::Pause => {
            if let Err(e) = commands::recording_pause(app.state()) {
                eprintln!("[auto-detect] couldn't pause the ended meeting: {}", errors::unmark(&e).0);
                let live = Live::read(app);
                app.state::<AutoDetect>().follow.lock().recording(&live, db::now_ms());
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
        FollowStep::OfferToResume => offer_to_resume(app),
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
        _ if calendar::pressed(app, id, action) => {}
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

/// Stops the live take for good. With the window hidden, a notification says
/// when it is saved.
pub(crate) fn stop(app: &AppHandle) {
    if !menubar::main_window_visible(app) {
        menubar::announce_when_saved(app);
    }
    finish(app);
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
    let accepted = state.prompts.lock().accept(id);
    if let Some(origin) = accepted {
        accept(app, Accepted::Call(origin));
    }
}

/// Records a meeting on the calendar, once a recording under way is saved.
pub(crate) fn take_notes_for(app: &AppHandle, meeting: Meeting) {
    if capture_idle(app) {
        accept(app, Accepted::Meeting(meeting));
        return;
    }
    app.state::<AutoDetect>().after_save.lock().record = Some(meeting);
    if Live::read(app).take.is_some() {
        stop(app);
    } else if capture_idle(app) {
        carry_on(app);
    }
}

fn accept(app: &AppHandle, accepted: Accepted) {
    if menubar::main_window_visible(app) {
        *app.state::<AutoDetect>().accepted.lock() = Some(accepted);
        let _ = app.emit(TAKE_NOTES_EVENT, ());
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = record(&app, accepted, None).await {
            menubar::notify(&app, tr(&app, Text::CouldntStartRecording), &e);
        }
    });
}

/// The window's answer to [`TAKE_NOTES_EVENT`]: `open` is the note on screen.
pub(crate) async fn record_accepted(app: &AppHandle, open: Option<String>) -> Result<db::Note, String> {
    let accepted = app.state::<AutoDetect>().accepted.lock().take();
    let accepted = accepted
        .ok_or_else(|| ErrorText::MeetingPromptExpired.get(interface_language::for_app(app)).to_string())?;
    record(app, accepted, open).await
}

async fn record(app: &AppHandle, accepted: Accepted, open: Option<String>) -> Result<db::Note, String> {
    if !menubar::claim_start(app) {
        return Err(ErrorText::AlreadyRecording.get(interface_language::for_app(app)).into());
    }
    let open = open.and_then(|id| open_note(app, &id));
    let meeting = match &accepted {
        Accepted::Call(origin) => meeting_of_call(app, origin),
        Accepted::Meeting(meeting) => Some(meeting.clone()),
    };
    let note_id = match (destination(open, meeting.as_ref()), &meeting) {
        (open, Some(meeting)) => commands::note_to_record(app, meeting, open.note())
            .inspect_err(|_| menubar::on_phase(app, Phase::Idle))?,
        (Destination::Open(id), None) => id,
        (Destination::New, None) => {
            menubar::new_note(app, &menubar::meeting_note_title(chrono::Local::now()))?
        }
    };
    menubar::start_recording(app, note_id.clone(), !menubar::main_window_visible(app)).await?;
    let take = app.state::<AppState>().recording.lock().session_id.clone();
    match (accepted, take) {
        (Accepted::Call(origin), Some(take)) => {
            calendar::recorded(app, meeting.as_ref());
            let state = app.state::<AutoDetect>();
            let on_mic = state.mic.lock().app_on_mic(origin);
            state.follow.lock().start(take, on_mic, meeting);
        }
        (Accepted::Meeting(meeting), take) => follow_meeting(app, take, meeting),
        (_, None) => {}
    }
    // The app or the meeting it ends by is known only now.
    calendar::look_again(app);
    let state = app.state::<AppState>();
    let conn = state.db.lock();
    db::get_note(&conn, &note_id).map_err(crate::commands::conn_command_err(&conn))
}

fn open_note(app: &AppHandle, id: &str) -> Option<OpenNote> {
    let note = db::get_note(&app.state::<AppState>().db.lock(), id).ok()?;
    let app_dir = app.path().app_data_dir().ok()?;
    let sessions = sessions::existing_session_count(&sessions::recordings_dir(&app_dir, id));
    let has_transcript = !note.transcript.trim().is_empty();
    Some(OpenNote { id: note.id, sessions, has_transcript, has_meeting: !commands::event_keys(app, id).is_empty() })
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

/// The meeting apps that have used the microphone, as the monitor reported
/// them, by app id.
#[derive(Default)]
pub(crate) struct MicHolders(HashMap<String, MicUse>);

struct MicUse {
    app: AppOnMic,
    /// The app's latest.
    call: Call,
    /// When it last took the microphone, which it can do several times in one call.
    on_since: i64,
    /// When it last left the microphone, in epoch milliseconds.
    left_at: i64,
}

impl MicUse {
    fn left(&mut self, now: i64) {
        self.call.on_mic = false;
        self.left_at = now;
    }
}

impl MicHolders {
    /// `origin` took the microphone, which begins `call` unless its app was in
    /// one until a moment ago and `call` isn't the next meeting's. True when it
    /// does.
    pub(crate) fn took(&mut self, origin: &Origin, call: Call, is_next: bool) -> bool {
        let Some(mic) = self.0.get_mut(&origin.app_id) else {
            let app = AppOnMic::new(origin.clone());
            self.0.insert(origin.app_id.clone(), MicUse { app, call, on_since: call.since, left_at: call.since });
            return true;
        };
        let away = call.since - mic.left_at;
        let had_left = !mic.call.on_mic && away >= Follow::LEAVE.as_millis() as i64;
        let is_new = had_left && (is_next || away >= Follow::REJOIN);
        mic.app.took(origin.clone());
        if had_left {
            mic.on_since = call.since;
        }
        mic.call = if is_new { call } else { Call { on_mic: true, ..mic.call } };
        is_new
    }

    pub(crate) fn let_go(&mut self, pid: u32, now: i64) {
        for mic in self.0.values_mut() {
            if mic.app.let_go(pid) {
                mic.left(now);
            }
        }
    }

    pub(crate) fn clear(&mut self, now: i64) {
        for mic in self.0.values_mut().filter(|mic| mic.call.on_mic) {
            mic.app.let_go_all();
            mic.left(now);
        }
    }

    /// `origin`'s app with every one of its processes on the microphone now.
    fn app_on_mic(&self, origin: Origin) -> AppOnMic {
        let holders = self.0.get(&origin.app_id).map(|mic| mic.app.holders.clone());
        AppOnMic { origin, holders: holders.unwrap_or_default() }
    }

    /// The latest call of `origin`'s app.
    pub(crate) fn call(&self, origin: &Origin) -> Option<Call> {
        self.0.get(&origin.app_id).map(|mic| mic.call)
    }

    /// The app on the microphone for `meeting`, the last to take it of
    /// several, and since when.
    pub(crate) fn on_call_of(&self, meeting: &Meeting) -> Option<(AppOnMic, i64)> {
        self.0
            .values()
            .filter(|mic| mic.call.on_mic && meeting.takes_call(&mic.call))
            .max_by_key(|mic| mic.on_since)
            .map(|mic| (mic.app.clone(), mic.on_since))
    }
}

/// Whether an app taking the microphone again at `now` is in `next`, rather
/// than back in the meeting it was in, `own`.
fn is_next(own: Option<&Meeting>, next: Option<&Meeting>, now: i64) -> bool {
    let Some(next) = next else { return false };
    match own {
        Some(own) if own.is(next) => false,
        Some(own) if own.ends_at <= now => true,
        Some(_) if now > next.starts_at + Follow::NEAR_START => false,
        _ => now >= next.starts_at - Follow::NEAR_START,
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

    /// `origin`'s app is in a new call: the prompt for the one before is to be
    /// taken back, and doesn't hold back one for this.
    pub(crate) fn take_back(&mut self, origin: &Origin) -> Option<String> {
        self.last_prompted.remove(&origin.app_id);
        self.shown.extract_if(|_, shown| shown.on_mic.is_app_of(origin)).map(|(id, _)| id).next()
    }

    /// The app behind prompt `id`, once: a prompt starts one recording.
    pub(crate) fn accept(&mut self, id: &str) -> Option<Origin> {
        self.shown.remove(id).map(|shown| shown.on_mic.origin)
    }

    /// The apps with a prompt on screen.
    pub(crate) fn apps(&self) -> impl Iterator<Item = &Origin> {
        self.shown.values().map(|shown| &shown.on_mic.origin)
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
    /// None while a file is imported, which holds the slot too.
    pub take: Option<String>,
    pub paused: bool,
    /// When it began, in epoch milliseconds.
    pub began: i64,
}

impl Live {
    fn read(app: &AppHandle) -> Live {
        let phase = menubar::current_phase(app);
        let state = app.state::<AppState>();
        let recording = state.recording.lock();
        let take = recording.live_take().filter(|_| phase != Some(Phase::Importing)).map(str::to_owned);
        let began = recording.session_started_at.as_deref().and_then(sessions::began).unwrap_or_default();
        Live { take, paused: phase == Some(Phase::Paused), began }
    }
}

/// The meeting behind the live take: one a prompt started, or one recorded into
/// an event's note.
#[derive(Default)]
pub(crate) struct Follow(Option<Followed>);

struct Followed {
    take: String,
    /// The app whose leaving ends the meeting; none in person.
    on_mic: Option<AppOnMic>,
    /// When that app took the microphone, if that is all that ties it to the
    /// meeting: it may only be testing it.
    found_at: Option<i64>,
    /// The meeting on the calendar.
    meeting: Option<Meeting>,
    /// Another meeting app on the microphone meanwhile: the meeting that comes
    /// next, or this one, if the user goes on with a take that slept.
    other: Option<AppOnMic>,
    stage: Stage,
    /// How many times its app has let go, so a pause it came back before is void.
    leavings: u64,
    /// When it last went on after a pause.
    resumed_at: Option<i64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Stage {
    InMeeting,
    /// Its app let go of the microphone; the take pauses unless it comes back.
    Leaving(u64),
    /// Paused: by Humla at that time, because the meeting ended or the Mac
    /// slept, or by the user (`None`), theirs to resume.
    Paused(Option<i64>),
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
    /// Ask whether to go on with a take paused for sleep.
    OfferToResume,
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
    const REJOIN: i64 = 5 * 60_000;
    /// How near its start the same app joins the next meeting, rather than the
    /// one it was in again.
    const NEAR_START: i64 = 5 * 60_000;
    /// How long an app may hold the microphone to test it.
    const MIC_TEST: i64 = 60_000;

    /// `take` records the call `on_mic` is in, and `meeting` if that is the
    /// call's.
    pub(crate) fn start(&mut self, take: String, on_mic: AppOnMic, meeting: Option<Meeting>) {
        self.follow(take, Some(on_mic), None, meeting);
    }

    /// `take` records `meeting`, and `call` is the app on the microphone for
    /// it, if any, and since when.
    pub(crate) fn start_meeting(&mut self, take: String, meeting: Meeting, call: Option<(AppOnMic, i64)>) {
        let (on_mic, since) = call.unzip();
        self.follow(take, on_mic, since, Some(meeting));
    }

    fn follow(&mut self, take: String, on_mic: Option<AppOnMic>, found_at: Option<i64>, meeting: Option<Meeting>) {
        let stage = Stage::InMeeting;
        self.0 = Some(Followed { take, on_mic, found_at, meeting, other: None, stage, leavings: 0, resumed_at: None });
    }

    fn live(&self, live: &Live) -> Option<&Followed> {
        self.0.as_ref().filter(|f| live.take.as_ref() == Some(&f.take))
    }

    pub(crate) fn is_following(&self, live: &Live) -> bool {
        self.live(live).is_some()
    }

    /// The meeting on the calendar that `live`, the take being recorded, is of.
    pub(crate) fn meeting(&self, live: &Live) -> Option<&Meeting> {
        self.live(live)?.meeting.as_ref()
    }

    /// What `live` leaves room for.
    pub(crate) fn slot(&self, live: &Live) -> Slot {
        match self.live(live) {
            Some(Followed { stage: Stage::Paused(_), .. }) => Slot::Paused,
            Some(followed) if followed.app().is_some() => Slot::Taken,
            None if !live.paused => Slot::ByHand(live.began),
            _ => Slot::InPerson,
        }
    }

    /// When the live take's meeting is due to end, if no app says when it does.
    /// None if the user went on recording after that.
    pub(crate) fn scheduled_end(&self, live: &Live) -> Option<i64> {
        let followed = self.live(live).filter(|f| f.app().is_none())?;
        let end = followed.meeting.as_ref()?.ends_at;
        followed.resumed_at.is_none_or(|at| at < end).then_some(end)
    }

    /// The live take's meeting, once it is past its [`Self::scheduled_end`].
    pub(crate) fn overdue(&self, live: &Live, now: i64) -> Option<&Meeting> {
        self.scheduled_end(live).filter(|end| *end <= now)?;
        self.meeting(live)
    }

    /// The meeting as `latest` has it now; it stays as it was if that has none.
    pub(crate) fn update(&mut self, latest: impl FnOnce(&Meeting) -> Option<Meeting>) {
        if let Some(meeting) = self.0.as_mut().and_then(|f| f.meeting.as_mut()) {
            if let Some(latest) = latest(meeting) {
                *meeting = latest;
            }
        }
    }

    /// The followed take while it is the live one; forgotten once it isn't.
    fn live_or_forget(&mut self, live: &Live) -> Option<&mut Followed> {
        if self.0.as_ref().is_some_and(|f| live.take.as_ref() != Some(&f.take)) {
            self.0 = None;
        }
        self.0.as_mut()
    }

    /// `call_of` is the meeting on the calendar the call belongs to, and
    /// `is_new` whether the app wasn't in that call a moment ago.
    pub(crate) fn app_started(
        &mut self,
        origin: &Origin,
        call_of: Option<&Meeting>,
        is_new: bool,
        live: &Live,
        now: i64,
    ) -> FollowStep {
        let Some(followed) = self.live_or_forget(live) else { return FollowStep::Nothing };
        let is_own = followed.is_call(call_of, now);
        let Some(on_mic) = &mut followed.on_mic else {
            if !is_own {
                return FollowStep::Nothing;
            }
            if followed.stage == Stage::InMeeting {
                followed.on_mic = Some(AppOnMic::new(origin.clone()));
                followed.found_at = Some(now);
            } else if followed.joins_meanwhile(origin) {
                // Paused for sleep, and the call can be another conversation.
                followed.found_at = Some(now);
                return FollowStep::OfferToResume;
            }
            return FollowStep::Nothing;
        };
        let same_app = on_mic.is_app_of(origin);
        let was_gone = on_mic.holders.is_empty();
        if same_app {
            on_mic.took(origin.clone());
        }
        let is_next = is_new && call_of.is_some() && !is_own;
        match (followed.stage, same_app) {
            (Stage::InMeeting, true) => {
                if was_gone && is_next {
                    followed.on_mic = None;
                }
                FollowStep::Nothing
            }
            (Stage::InMeeting, false) => {
                followed.joins_meanwhile(origin);
                FollowStep::Nothing
            }
            (Stage::Paused(_), true) if is_next => {
                self.0 = None;
                FollowStep::Finish(origin.clone())
            }
            (Stage::Leaving(_) | Stage::Paused(None), true) => {
                followed.stage = Stage::InMeeting;
                FollowStep::Nothing
            }
            (Stage::Paused(Some(at)), true) if (at..at + Self::REJOIN).contains(&now) => {
                followed.stage = Stage::InMeeting;
                FollowStep::Resume
            }
            _ => {
                self.0 = None;
                FollowStep::Finish(origin.clone())
            }
        }
    }

    pub(crate) fn app_stopped(&mut self, origin: &Origin, live: &Live, now: i64) -> FollowStep {
        let Some(followed) = self.live_or_forget(live) else { return FollowStep::Nothing };
        let Some(on_mic) = followed.on_mic.as_mut().filter(|own| own.is_app_of(origin)) else {
            followed.other.take_if(|other| other.is_app_of(origin) && other.let_go(origin.pid));
            return FollowStep::Nothing;
        };
        if !on_mic.let_go(origin.pid) || followed.stage != Stage::InMeeting {
            return FollowStep::Nothing;
        }
        if followed.found_at.is_some_and(|at| now - at < Self::MIC_TEST) {
            followed.on_mic = followed.other.take();
            followed.found_at = followed.on_mic.as_ref().map(|_| now);
            return FollowStep::Nothing;
        }
        followed.leavings += 1;
        followed.stage = Stage::Leaving(followed.leavings);
        FollowStep::PauseLater(followed.leavings)
    }

    /// The wait [`FollowStep::PauseLater`] asked for is over.
    pub(crate) fn pause_due(&mut self, leaving: u64, live: &Live, now: i64) -> FollowStep {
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
    pub(crate) fn slept(&mut self, live: &Live, now: i64) -> FollowStep {
        let Some(followed) = self.live_or_forget(live) else { return FollowStep::Nothing };
        let ended = matches!(followed.stage, Stage::Leaving(_));
        followed.stage = Stage::Paused(Some(now));
        if ended { FollowStep::Pause } else { FollowStep::Nothing }
    }

    /// The live take is recording: resumed by anyone, or never paused at all.
    pub(crate) fn recording(&mut self, live: &Live, now: i64) {
        if let Some(followed) = self.live_or_forget(live) {
            if matches!(followed.stage, Stage::Paused(_)) {
                followed.stage = Stage::InMeeting;
                followed.resumed_at = Some(now);
                if followed.on_mic.is_none() {
                    followed.on_mic = followed.other.take();
                }
            }
        }
    }
}

impl Followed {
    /// The app that says when the meeting ends: not one that had left when the
    /// user went on recording.
    fn app(&self) -> Option<&AppOnMic> {
        self.on_mic.as_ref().filter(|app| self.stage != Stage::InMeeting || !app.holders.is_empty())
    }

    /// `origin`'s app is on the microphone besides the take's own. True when
    /// none of its processes was before.
    fn joins_meanwhile(&mut self, origin: &Origin) -> bool {
        match &mut self.other {
            Some(other) if other.is_app_of(origin) => {
                other.took(origin.clone());
                false
            }
            other => {
                *other = Some(AppOnMic::new(origin.clone()));
                true
            }
        }
    }

    /// Whether the call an app is in at `now` is this take's meeting. Of two it
    /// fits, the user chose this one, so it is unless the other starts nearer.
    /// `call_of` is none while its calendar is out of the store, too.
    fn is_call(&self, call_of: Option<&Meeting>, now: i64) -> bool {
        let Some(own) = &self.meeting else { return false };
        let apart = |m: &Meeting| (m.starts_at - now).abs();
        let fits = || own.takes_call(&Call::begun(now)) && call_of.is_none_or(|of| apart(own) <= apart(of));
        call_of.is_some_and(|of| of.is(own)) || fits()
    }
}

/// The note on screen when a prompt is accepted.
pub(crate) struct OpenNote {
    pub id: String,
    pub sessions: usize,
    pub has_transcript: bool,
    /// It is the note of a meeting on the calendar.
    pub has_meeting: bool,
}

/// Where an accepted meeting records.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Destination {
    Open(String),
    New,
}

impl Destination {
    fn note(&self) -> Option<&str> {
        match self {
            Destination::Open(id) => Some(id),
            Destination::New => None,
        }
    }
}

/// Into the open note only while nothing has been recorded into it: someone who
/// made a note and typed the agenda before joining gets the meeting there. A
/// call of no `meeting` leaves a meeting's note alone.
pub(crate) fn destination(open: Option<OpenNote>, meeting: Option<&Meeting>) -> Destination {
    let is_fresh = |note: &OpenNote| note.sessions == 0 && !note.has_transcript;
    match open {
        Some(note) if is_fresh(&note) && (meeting.is_some() || !note.has_meeting) => Destination::Open(note.id),
        _ => Destination::New,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::calendar::fixture::{at, MINUTE};

    fn zoom(pid: u32) -> Origin {
        Origin { app_id: "us.zoom.xos".into(), app_name: "Zoom".into(), pid }
    }

    fn secs(n: u64) -> Duration {
        Duration::from_secs(n)
    }

    const SECOND: i64 = 1000;
    /// Ten in the morning, when Weekly sync below starts.
    const NOW: i64 = 600 * MINUTE;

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

    /// The prompt for the meeting before went unanswered.
    #[test]
    fn the_same_apps_next_meeting_gets_a_prompt_of_its_own() {
        let mut prompts = Prompts::default();
        let start = Instant::now();
        let first = prompts.prompt(zoom(100), start).expect("first prompt");
        prompts.release(100, start + secs(50));
        assert_eq!(prompts.take_back(&chrome(200)), None);
        assert_eq!(prompts.take_back(&zoom(100)), Some(first.clone()));
        let next = prompts.prompt(zoom(100), start + secs(55)).expect("the next one's");
        assert_ne!(next, first);
        assert!(prompts.accept(&first).is_none());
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
        Some(OpenNote { id: "n-1".into(), sessions, has_transcript, has_meeting: false })
    }

    #[test]
    fn a_fresh_open_note_takes_the_meeting() {
        assert_eq!(destination(open(0, false), None), Destination::Open("n-1".into()));
    }

    #[test]
    fn a_note_already_recorded_into_makes_way_for_a_new_one() {
        assert_eq!(destination(open(1, true), None), Destination::New);
        assert_eq!(destination(open(1, false), None), Destination::New);
        // A transcript without a local take: synced, imported long ago, or legacy.
        assert_eq!(destination(open(0, true), None), Destination::New);
    }

    /// A colleague calls while the user prepares for the afternoon.
    #[test]
    fn a_call_of_no_meeting_leaves_a_meetings_note_alone() {
        let prepared = || open(0, false).map(|note| OpenNote { has_meeting: true, ..note });
        assert_eq!(destination(prepared(), None), Destination::New);
        // It can be this meeting's own.
        assert_eq!(destination(prepared(), Some(&sync())), Destination::Open("n-1".into()));
    }

    #[test]
    fn with_no_note_open_the_meeting_gets_a_new_one() {
        assert_eq!(destination(None, None), Destination::New);
    }

    fn recording(take: &str) -> Live {
        Live { take: Some(take.into()), paused: false, began: NOW }
    }

    fn paused(take: &str) -> Live {
        Live { take: Some(take.into()), paused: true, began: NOW }
    }

    fn nothing_live() -> Live {
        Live { take: None, paused: false, began: 0 }
    }

    fn following_zoom() -> Follow {
        let mut follow = Follow::default();
        follow.start("t1".into(), AppOnMic::new(zoom(100)), None);
        follow
    }

    fn leaving(follow: &mut Follow, live: &Live) -> u64 {
        match follow.app_stopped(&zoom(100), live, NOW) {
            FollowStep::PauseLater(leaving) => leaving,
            step => panic!("expected a pause to wait, got {step:?}"),
        }
    }

    /// Zoom let go, and the take paused at `at`.
    fn ended(follow: &mut Follow, at: i64) {
        let leaving = leaving(follow, &recording("t1"));
        assert_eq!(follow.pause_due(leaving, &recording("t1"), at), FollowStep::Pause);
    }

    #[test]
    fn a_take_follows_its_app_on_the_microphone_as_it_is_once_recording() {
        let mut mic = MicHolders::default();
        mic.took(&zoom(100), Call::begun(NOW), false);
        mic.took(&chrome(200), Call::begun(NOW), false);
        // Accepted while 100 held it; 101 took over as the take started.
        mic.let_go(100, NOW);
        mic.took(&zoom(101), Call::begun(NOW), false);
        let mut follow = Follow::default();
        follow.start("t1".into(), mic.app_on_mic(zoom(100)), None);
        assert_eq!(follow.app_stopped(&zoom(101), &recording("t1"), NOW), FollowStep::PauseLater(1));
    }

    #[test]
    fn a_take_whose_app_let_go_before_it_began_waits_for_the_app() {
        let mic = MicHolders::default();
        let mut follow = Follow::default();
        follow.start("t1".into(), mic.app_on_mic(zoom(100)), None);
        assert_eq!(follow.app_started(&zoom(102), None, true, &recording("t1"), NOW), FollowStep::Nothing);
        assert_eq!(follow.app_stopped(&zoom(102), &recording("t1"), NOW), FollowStep::PauseLater(1));
    }

    #[test]
    fn the_take_pauses_a_moment_after_its_app_lets_go() {
        let mut follow = following_zoom();
        let leaving = leaving(&mut follow, &recording("t1"));
        assert_eq!(follow.pause_due(leaving, &recording("t1"), NOW), FollowStep::Pause);
    }

    #[test]
    fn the_app_back_within_the_moment_calls_the_pause_off() {
        let mut follow = following_zoom();
        let leaving = leaving(&mut follow, &recording("t1"));
        assert_eq!(follow.app_started(&zoom(100), None, false, &recording("t1"), NOW), FollowStep::Nothing);
        assert_eq!(follow.pause_due(leaving, &recording("t1"), NOW), FollowStep::Nothing);
    }

    #[test]
    fn the_app_back_after_the_pause_resumes_the_take() {
        let mut follow = following_zoom();
        ended(&mut follow, NOW);
        assert_eq!(follow.app_started(&zoom(100), None, false, &paused("t1"), NOW + 60 * SECOND), FollowStep::Resume);
    }

    #[test]
    fn the_app_back_five_minutes_on_is_a_new_meeting() {
        let mut follow = following_zoom();
        ended(&mut follow, NOW);
        assert_eq!(follow.app_started(&zoom(300), None, true, &paused("t1"), NOW + 300 * SECOND), FollowStep::Finish(zoom(300)));
    }

    #[test]
    fn another_meeting_app_after_the_pause_saves_the_take_and_is_prompted_for() {
        let mut follow = following_zoom();
        ended(&mut follow, NOW);
        assert_eq!(follow.app_started(&chrome(200), None, true, &paused("t1"), NOW + 10 * SECOND), FollowStep::Finish(chrome(200)));
        assert_eq!(follow.app_started(&zoom(100), None, false, &paused("t1"), NOW + 20 * SECOND), FollowStep::Nothing);
    }

    #[test]
    fn another_meeting_app_in_the_moment_before_the_pause_saves_the_take() {
        let mut follow = following_zoom();
        leaving(&mut follow, &recording("t1"));
        assert_eq!(follow.app_started(&chrome(200), None, true, &recording("t1"), NOW), FollowStep::Finish(chrome(200)));
    }

    #[test]
    fn another_meeting_app_joined_before_this_one_ends_is_prompted_for_once_it_does() {
        let mut follow = following_zoom();
        assert_eq!(follow.app_started(&chrome(200), None, true, &recording("t1"), NOW), FollowStep::Nothing);
        let leaving = leaving(&mut follow, &recording("t1"));
        assert_eq!(follow.pause_due(leaving, &recording("t1"), NOW), FollowStep::Finish(chrome(200)));
    }

    #[test]
    fn another_meeting_app_that_came_and_went_changes_nothing() {
        let mut follow = following_zoom();
        assert_eq!(follow.app_started(&chrome(200), None, true, &recording("t1"), NOW), FollowStep::Nothing);
        assert_eq!(follow.app_stopped(&chrome(200), &recording("t1"), NOW), FollowStep::Nothing);
        let leaving = leaving(&mut follow, &recording("t1"));
        assert_eq!(follow.pause_due(leaving, &recording("t1"), NOW), FollowStep::Pause);
    }

    #[test]
    fn a_take_stopped_by_hand_is_never_paused_later() {
        let mut follow = following_zoom();
        assert_eq!(follow.app_stopped(&zoom(100), &nothing_live(), NOW), FollowStep::Nothing);
        assert_eq!(follow.app_started(&zoom(100), None, false, &recording("t2"), NOW), FollowStep::Nothing);
        assert_eq!(follow.app_stopped(&zoom(100), &recording("t2"), NOW), FollowStep::Nothing);
    }

    #[test]
    fn a_take_stopped_while_the_pause_waits_is_never_paused() {
        let mut follow = following_zoom();
        let leaving = leaving(&mut follow, &recording("t1"));
        assert_eq!(follow.pause_due(leaving, &nothing_live(), NOW), FollowStep::Nothing);
    }

    #[test]
    fn a_take_the_user_paused_is_theirs_to_resume() {
        let mut follow = following_zoom();
        let leaving = leaving(&mut follow, &paused("t1"));
        assert_eq!(follow.pause_due(leaving, &paused("t1"), NOW), FollowStep::Nothing);
        assert_eq!(follow.app_started(&zoom(100), None, false, &paused("t1"), NOW), FollowStep::Nothing);
    }

    #[test]
    fn a_take_the_user_paused_is_saved_when_another_meeting_begins() {
        let mut follow = following_zoom();
        let leaving = leaving(&mut follow, &paused("t1"));
        follow.pause_due(leaving, &paused("t1"), NOW);
        assert_eq!(follow.app_started(&chrome(200), None, true, &paused("t1"), NOW), FollowStep::Finish(chrome(200)));
    }

    #[test]
    fn the_meeting_ends_only_once_every_one_of_its_processes_lets_go() {
        let mut follow = following_zoom();
        assert_eq!(follow.app_started(&zoom(101), None, false, &recording("t1"), NOW), FollowStep::Nothing);
        assert_eq!(follow.app_stopped(&zoom(100), &recording("t1"), NOW), FollowStep::Nothing);
        assert!(matches!(follow.app_stopped(&zoom(101), &recording("t1"), NOW), FollowStep::PauseLater(_)));
    }

    #[test]
    fn the_app_back_after_sleep_resumes_the_take() {
        let mut follow = following_zoom();
        assert_eq!(follow.slept(&recording("t1"), NOW), FollowStep::Nothing);
        assert_eq!(follow.app_started(&zoom(100), None, false, &paused("t1"), NOW + 120 * SECOND), FollowStep::Resume);
    }

    #[test]
    fn hours_asleep_count_against_the_five_minutes() {
        let mut follow = following_zoom();
        follow.slept(&recording("t1"), NOW);
        assert_eq!(follow.app_started(&zoom(300), None, true, &paused("t1"), NOW + 240 * MINUTE), FollowStep::Finish(zoom(300)));
    }

    #[test]
    fn a_meeting_left_just_before_the_lid_closes_has_ended() {
        let mut follow = following_zoom();
        let leaving = leaving(&mut follow, &recording("t1"));
        assert_eq!(follow.slept(&recording("t1"), NOW), FollowStep::Pause);
        assert_eq!(follow.pause_due(leaving, &paused("t1"), NOW), FollowStep::Nothing);
    }

    #[test]
    fn a_take_humla_failed_to_pause_is_followed_as_recording() {
        let mut follow = following_zoom();
        ended(&mut follow, NOW);
        follow.recording(&recording("t1"), NOW);
        assert_eq!(follow.app_started(&chrome(200), None, true, &recording("t1"), NOW + 10 * SECOND), FollowStep::Nothing);
    }

    /// From ten to half past.
    fn sync() -> Meeting {
        at("sync", "Weekly sync", NOW)
    }

    /// Right after it.
    fn review() -> Meeting {
        at("review", "Design review", NOW + 30 * MINUTE)
    }

    /// Weekly sync's take, with nobody's app on the microphone.
    fn in_person() -> Follow {
        let mut follow = Follow::default();
        follow.start_meeting("t1".into(), sync(), None);
        follow
    }

    /// Weekly sync's take, started from the prompt for its Zoom call.
    fn on_zoom() -> Follow {
        let mut follow = Follow::default();
        follow.start("t1".into(), AppOnMic::new(zoom(100)), Some(sync()));
        follow
    }

    #[test]
    fn a_meeting_is_on_the_app_that_took_the_microphone_around_its_start() {
        let mut mic = MicHolders::default();
        assert!(mic.on_call_of(&sync()).is_none());
        // On since before the meeting can have begun, so it is something else.
        mic.took(&chrome(200), Call::begun(NOW - 20 * MINUTE), false);
        assert!(mic.on_call_of(&sync()).is_none());
        mic.took(&zoom(100), Call::begun(NOW - 2 * MINUTE), false);
        let (app, since) = mic.on_call_of(&sync()).expect("zoom is in the call");
        assert!(app.is_app_of(&zoom(100)) && since == NOW - 2 * MINUTE);
        // Off again and back, Chrome is the last to join.
        mic.let_go(200, NOW - 10 * MINUTE);
        mic.took(&chrome(201), Call::begun(NOW + MINUTE), false);
        assert!(mic.on_call_of(&sync()).is_some_and(|(app, _)| app.is_app_of(&chrome(201))));
        mic.clear(NOW + 2 * MINUTE);
        assert!(mic.on_call_of(&sync()).is_none());
    }

    /// It may only be testing it again, so how long it has had it counts.
    #[test]
    fn a_meetings_app_is_found_with_when_it_last_took_the_microphone() {
        let mut mic = MicHolders::default();
        let since = |mic: &MicHolders| mic.on_call_of(&sync()).map(|(_, since)| since);
        mic.took(&zoom(100), Call::begun(NOW - 5 * MINUTE), false);
        mic.let_go(100, NOW - 4 * MINUTE);
        mic.took(&zoom(100), Call::begun(NOW - 2 * MINUTE), false);
        assert_eq!(since(&mic), Some(NOW - 2 * MINUTE));
        // Another headset.
        mic.let_go(100, NOW);
        mic.took(&zoom(100), Call::begun(NOW + 2 * SECOND), false);
        assert_eq!(since(&mic), Some(NOW - 2 * MINUTE));
    }

    #[test]
    fn a_call_lasts_from_when_its_app_took_the_microphone() {
        let mut mic = MicHolders::default();
        assert!(mic.took(&zoom(100), Call::begun(NOW), false));
        assert!(!mic.took(&zoom(101), Call::begun(NOW + MINUTE), true));
        mic.let_go(100, NOW + 2 * MINUTE);
        assert_eq!(mic.call(&zoom(101)), Some(Call::begun(NOW)));
        mic.let_go(101, NOW + 3 * MINUTE);
        assert_eq!(mic.call(&zoom(101)), Some(Call { on_mic: false, ..Call::begun(NOW) }));
        assert_eq!(mic.call(&chrome(200)), None);
    }

    #[test]
    fn an_app_back_within_five_minutes_is_in_the_same_call() {
        let mut mic = MicHolders::default();
        mic.took(&zoom(100), Call::begun(NOW), false);
        mic.let_go(100, NOW + 10 * MINUTE);
        assert!(!mic.took(&zoom(101), Call::begun(NOW + 15 * MINUTE - 1), false));
        assert_eq!(mic.call(&zoom(101)), Some(Call::begun(NOW)));
        mic.let_go(101, NOW + 20 * MINUTE);
        assert!(mic.took(&zoom(102), Call::begun(NOW + 25 * MINUTE), false));
        assert_eq!(mic.call(&zoom(102)), Some(Call::begun(NOW + 25 * MINUTE)));
    }

    #[test]
    fn an_app_back_for_the_next_meeting_is_in_a_new_call() {
        let mut mic = MicHolders::default();
        mic.took(&zoom(100), Call::begun(NOW), false);
        mic.let_go(100, NOW + 29 * MINUTE);
        // Another headset, however near that meeting is.
        assert!(!mic.took(&zoom(100), Call::begun(NOW + 29 * MINUTE + 2 * SECOND), true));
        mic.let_go(100, NOW + 30 * MINUTE);
        let next = Call::begun(NOW + 30 * MINUTE + 4 * SECOND);
        assert!(mic.took(&zoom(100), next, true));
        assert_eq!(mic.call(&zoom(100)), Some(next));
    }

    #[test]
    fn an_app_is_back_for_the_next_meeting_from_five_minutes_before_it_or_once_its_own_is_over() {
        let is_next = |own: Option<&Meeting>, next: Option<&Meeting>, minutes: i64| {
            super::is_next(own, next, NOW + minutes * MINUTE)
        };
        assert!(!is_next(Some(&sync()), Some(&review()), 24));
        assert!(is_next(Some(&sync()), Some(&review()), 25));
        assert!(!is_next(Some(&sync()), Some(&sync()), 3));
        assert!(!is_next(Some(&sync()), None, 40));
        assert!(is_next(None, Some(&sync()), -5) && !is_next(None, Some(&sync()), -6));
        // Weekly sync ran over, into the ten minutes before one that starts later.
        let later = at("later", "Interview", NOW + 41 * MINUTE);
        assert!(is_next(Some(&sync()), Some(&later), 31));
    }

    /// An hour's meeting, with another in the middle of it that the user isn't in.
    #[test]
    fn an_app_is_back_in_a_long_meeting_from_five_minutes_after_the_next_ones_start() {
        let long = Meeting { ends_at: NOW + 60 * MINUTE, ..sync() };
        let is_next = |own: Option<&Meeting>, minutes: i64| super::is_next(own, Some(&review()), NOW + minutes * MINUTE);
        assert!(is_next(Some(&long), 35) && !is_next(Some(&long), 36));
        // Nothing says that a call of no meeting is still on.
        assert!(is_next(None, 44));
    }

    #[test]
    fn a_meetings_take_follows_the_first_app_to_join_its_call() {
        let mut follow = in_person();
        assert_eq!(follow.slot(&recording("t1")), Slot::InPerson);
        let joined = NOW + 2 * MINUTE;
        assert_eq!(follow.app_started(&zoom(100), Some(&sync()), true, &recording("t1"), joined), FollowStep::Nothing);
        assert_eq!(follow.slot(&recording("t1")), Slot::Taken);
        let left = follow.app_stopped(&zoom(100), &recording("t1"), NOW + 20 * MINUTE);
        assert_eq!(left, FollowStep::PauseLater(1));
    }

    /// It had dropped out as the recording began.
    #[test]
    fn a_meetings_take_follows_an_app_back_in_its_call_however_late() {
        let mut follow = in_person();
        follow.app_started(&zoom(100), Some(&sync()), false, &recording("t1"), NOW + 21 * MINUTE);
        assert_eq!(follow.slot(&recording("t1")), Slot::Taken);
    }

    /// Two meetings start at ten, and the calendar has the call down as the
    /// other's.
    #[test]
    fn a_call_that_fits_the_recorded_meeting_as_well_is_that_ones() {
        let other = at("other", "Interview", NOW);
        let mut follow = in_person();
        follow.app_started(&zoom(100), Some(&other), true, &recording("t1"), NOW);
        assert_eq!(follow.slot(&recording("t1")), Slot::Taken);
        // It ends, the user goes on recording, and then joins again.
        let mut follow = on_zoom();
        ended(&mut follow, NOW + 6 * MINUTE);
        follow.recording(&recording("t1"), NOW + 7 * MINUTE);
        follow.app_started(&zoom(100), Some(&other), true, &recording("t1"), NOW + 13 * MINUTE);
        assert_eq!(follow.slot(&recording("t1")), Slot::Taken);
    }

    #[test]
    fn a_meetings_take_doesnt_follow_another_call() {
        let nearer = at("nearer", "Interview", NOW + 10 * MINUTE);
        let mut follow = in_person();
        follow.app_started(&zoom(100), Some(&nearer), true, &recording("t1"), NOW + 6 * MINUTE);
        follow.app_started(&chrome(200), None, true, &recording("t1"), NOW + 16 * MINUTE);
        assert_eq!(follow.slot(&recording("t1")), Slot::InPerson);
        assert_eq!(follow.app_stopped(&zoom(100), &recording("t1"), NOW + 20 * MINUTE), FollowStep::Nothing);
    }

    /// Its calendar has dropped out of the store.
    #[test]
    fn a_meeting_no_longer_on_the_calendar_still_has_its_call() {
        let mut follow = in_person();
        follow.app_started(&zoom(100), None, false, &recording("t1"), NOW + 15 * MINUTE);
        assert_eq!(follow.slot(&recording("t1")), Slot::Taken);
    }

    #[test]
    fn an_app_testing_the_microphone_doesnt_end_a_meeting_in_person() {
        let mut follow = in_person();
        follow.app_started(&zoom(100), Some(&sync()), true, &recording("t1"), NOW);
        let tested = follow.app_stopped(&zoom(100), &recording("t1"), NOW + 59 * SECOND);
        assert_eq!((tested, follow.slot(&recording("t1"))), (FollowStep::Nothing, Slot::InPerson));
        // Then it joins.
        follow.app_started(&zoom(100), Some(&sync()), false, &recording("t1"), NOW + 2 * MINUTE);
        let left = follow.app_stopped(&zoom(100), &recording("t1"), NOW + 3 * MINUTE);
        assert_eq!(left, FollowStep::PauseLater(1));
    }

    #[test]
    fn a_new_device_during_a_call_is_no_microphone_test() {
        let mut follow = in_person();
        follow.app_started(&zoom(100), Some(&sync()), true, &recording("t1"), NOW);
        let switching = follow.app_stopped(&zoom(100), &recording("t1"), NOW + 10 * MINUTE);
        assert_eq!(switching, FollowStep::PauseLater(1));
        follow.app_started(&zoom(100), None, false, &recording("t1"), NOW + 10 * MINUTE + SECOND);
        let left = follow.app_stopped(&zoom(100), &recording("t1"), NOW + 10 * MINUTE + 30 * SECOND);
        assert_eq!(left, FollowStep::PauseLater(2));
    }

    #[test]
    fn the_app_joining_after_another_tested_the_microphone_is_followed() {
        let mut follow = in_person();
        follow.app_started(&zoom(100), Some(&sync()), true, &recording("t1"), NOW);
        follow.app_started(&chrome(200), Some(&sync()), true, &recording("t1"), NOW + 5 * SECOND);
        follow.app_stopped(&zoom(100), &recording("t1"), NOW + 10 * SECOND);
        assert_eq!(follow.slot(&recording("t1")), Slot::Taken);
        let left = follow.app_stopped(&chrome(200), &recording("t1"), NOW + 20 * MINUTE);
        assert_eq!(left, FollowStep::PauseLater(1));
    }

    #[test]
    fn the_same_app_back_for_the_next_meeting_saves_the_take() {
        let mut follow = on_zoom();
        ended(&mut follow, NOW + 28 * MINUTE);
        let joined = follow.app_started(&zoom(100), Some(&review()), true, &paused("t1"), NOW + 29 * MINUTE);
        assert_eq!(joined, FollowStep::Finish(zoom(100)));
    }

    /// Two meetings start at ten. The take is of one, and the call counts as
    /// the other's.
    #[test]
    fn the_same_call_back_is_never_the_next_meeting() {
        let other = at("other", "Interview", NOW);
        let mut follow = on_zoom();
        ended(&mut follow, NOW + 20 * MINUTE);
        let back = follow.app_started(&zoom(100), Some(&other), false, &paused("t1"), NOW + 21 * MINUTE);
        assert_eq!(back, FollowStep::Resume);
    }

    /// The invitation came once the call was under way.
    #[test]
    fn a_call_that_gets_an_event_later_is_the_same_call() {
        let mut follow = following_zoom();
        ended(&mut follow, NOW + 8 * MINUTE);
        let back = follow.app_started(&zoom(100), Some(&sync()), false, &paused("t1"), NOW + 9 * MINUTE);
        assert_eq!(back, FollowStep::Resume);
    }

    #[test]
    fn the_same_app_back_for_its_own_meeting_resumes_the_take() {
        let mut follow = on_zoom();
        ended(&mut follow, NOW + 12 * MINUTE);
        let back = follow.app_started(&zoom(100), Some(&sync()), false, &paused("t1"), NOW + 13 * MINUTE);
        assert_eq!(back, FollowStep::Resume);
    }

    /// It ran over, into the ten minutes before one that starts later.
    #[test]
    fn the_same_app_back_once_its_meeting_is_over_is_the_next_one() {
        let later = at("review", "Design review", NOW + 40 * MINUTE);
        let mut follow = on_zoom();
        ended(&mut follow, NOW + 31 * MINUTE);
        let joined = follow.app_started(&zoom(100), Some(&later), true, &paused("t1"), NOW + 33 * MINUTE);
        assert_eq!(joined, FollowStep::Finish(zoom(100)));
    }

    #[test]
    fn a_call_without_an_event_makes_way_for_one_with_one() {
        let mut follow = following_zoom();
        ended(&mut follow, NOW - 3 * MINUTE);
        let joined = follow.app_started(&zoom(100), Some(&sync()), true, &paused("t1"), NOW - 2 * MINUTE);
        assert_eq!(joined, FollowStep::Finish(zoom(100)));
    }

    #[test]
    fn a_take_the_user_paused_is_saved_when_the_same_app_joins_the_next_meeting() {
        let mut follow = on_zoom();
        let leaving = leaving(&mut follow, &paused("t1"));
        follow.pause_due(leaving, &paused("t1"), NOW);
        let joined = follow.app_started(&zoom(100), Some(&review()), true, &paused("t1"), NOW + 29 * MINUTE);
        assert_eq!(joined, FollowStep::Finish(zoom(100)));
    }

    /// The call can be another conversation: only its time says it is the
    /// meeting's.
    #[test]
    fn a_take_paused_for_sleep_is_the_users_to_resume_as_a_call_begins() {
        let own = sync();
        for (call_of, minutes) in [(Some(&own), 4), (Some(&own), 8), (None, 4), (None, 8)] {
            let joined = NOW + minutes * MINUTE;
            let mut follow = in_person();
            assert_eq!(follow.slept(&recording("t1"), NOW), FollowStep::Nothing);
            let step = follow.app_started(&zoom(100), call_of, true, &paused("t1"), joined);
            assert_eq!(step, FollowStep::OfferToResume);
            // Another of its processes.
            let same = follow.app_started(&zoom(101), call_of, false, &paused("t1"), joined);
            assert_eq!(same, FollowStep::Nothing);
            // Nothing else about the take has changed.
            assert_eq!(follow.slot(&paused("t1")), Slot::Paused);
            assert_eq!(follow.scheduled_end(&paused("t1")), Some(own.ends_at));
        }
    }

    #[test]
    fn a_take_paused_for_sleep_is_asked_about_again_when_an_app_that_tested_the_microphone_joins() {
        let mut follow = in_person();
        follow.slept(&recording("t1"), NOW);
        follow.app_started(&zoom(100), Some(&sync()), true, &paused("t1"), NOW + 4 * MINUTE);
        follow.app_stopped(&zoom(100), &paused("t1"), NOW + 4 * MINUTE + 10 * SECOND);
        let joined = follow.app_started(&zoom(100), Some(&sync()), false, &paused("t1"), NOW + 8 * MINUTE);
        assert_eq!(joined, FollowStep::OfferToResume);
    }

    #[test]
    fn a_take_the_user_resumes_during_its_call_ends_with_it() {
        let mut follow = in_person();
        follow.slept(&recording("t1"), NOW);
        follow.app_started(&zoom(100), Some(&sync()), true, &paused("t1"), NOW + 8 * MINUTE);
        follow.recording(&recording("t1"), NOW + 20 * MINUTE);
        assert_eq!(follow.slot(&recording("t1")), Slot::Taken);
        // Soon after, but no test: it has been in the call for twelve minutes.
        let left = follow.app_stopped(&zoom(100), &recording("t1"), NOW + 20 * MINUTE + 30 * SECOND);
        assert_eq!(left, FollowStep::PauseLater(1));
    }

    #[test]
    fn a_take_the_user_resumes_is_in_person_when_the_app_only_tested_the_microphone() {
        let mut follow = in_person();
        follow.slept(&recording("t1"), NOW);
        follow.app_started(&zoom(100), Some(&sync()), true, &paused("t1"), NOW + 4 * MINUTE);
        follow.recording(&recording("t1"), NOW + 4 * MINUTE + 20 * SECOND);
        let tested = follow.app_stopped(&zoom(100), &recording("t1"), NOW + 4 * MINUTE + 30 * SECOND);
        assert_eq!((tested, follow.slot(&recording("t1"))), (FollowStep::Nothing, Slot::InPerson));
    }

    #[test]
    fn a_take_the_user_resumes_after_another_conversation_is_in_person() {
        let mut follow = in_person();
        follow.slept(&recording("t1"), NOW);
        follow.app_started(&zoom(100), None, true, &paused("t1"), NOW + 4 * MINUTE);
        follow.app_stopped(&zoom(100), &paused("t1"), NOW + 12 * MINUTE);
        follow.recording(&recording("t1"), NOW + 13 * MINUTE);
        assert_eq!(follow.slot(&recording("t1")), Slot::InPerson);
    }

    #[test]
    fn a_take_leaves_room_for_the_next_meeting_once_its_call_has_ended() {
        let mut follow = on_zoom();
        assert_eq!(follow.slot(&recording("t1")), Slot::Taken);
        leaving(&mut follow, &recording("t1"));
        assert_eq!(follow.slot(&recording("t1")), Slot::Taken);
        follow.pause_due(1, &recording("t1"), NOW + 28 * MINUTE);
        assert_eq!(follow.slot(&paused("t1")), Slot::Paused);
    }

    #[test]
    fn a_take_started_by_hand_is_known_by_when_it_began() {
        let follow = on_zoom();
        assert_eq!(follow.slot(&recording("t2")), Slot::ByHand(NOW));
        assert!(follow.meeting(&recording("t2")).is_none());
        // Paused, it records nothing of a meeting that starts.
        assert_eq!(follow.slot(&paused("t2")), Slot::InPerson);
    }

    /// The call is over, and the room keeps talking.
    #[test]
    fn a_take_the_user_goes_on_with_after_its_call_is_in_person() {
        let mut follow = on_zoom();
        ended(&mut follow, NOW + 20 * MINUTE);
        assert_eq!(follow.scheduled_end(&paused("t1")), None);
        follow.recording(&recording("t1"), NOW + 21 * MINUTE);
        assert_eq!(follow.slot(&recording("t1")), Slot::InPerson);
        assert_eq!(follow.scheduled_end(&recording("t1")), Some(NOW + 30 * MINUTE));
        // Someone joins the call again after all.
        follow.app_started(&zoom(100), Some(&sync()), false, &recording("t1"), NOW + 22 * MINUTE);
        assert_eq!(follow.slot(&recording("t1")), Slot::Taken);
        assert_eq!(follow.app_stopped(&zoom(100), &recording("t1"), NOW + 25 * MINUTE), FollowStep::PauseLater(2));
    }

    #[test]
    fn a_take_the_user_goes_on_with_past_the_scheduled_end_is_theirs_to_stop() {
        let mut follow = on_zoom();
        ended(&mut follow, NOW + 31 * MINUTE);
        follow.recording(&recording("t1"), NOW + 32 * MINUTE);
        assert_eq!(follow.scheduled_end(&recording("t1")), None);
        assert_eq!(follow.overdue(&recording("t1"), NOW + 33 * MINUTE), None);
    }

    /// Two tabs of one browser, or the monitor has started over.
    #[test]
    fn an_app_that_joins_the_next_meeting_as_well_is_still_in_this_one() {
        let mut follow = on_zoom();
        let joined = follow.app_started(&zoom(101), Some(&review()), true, &recording("t1"), NOW + 28 * MINUTE);
        assert_eq!((joined, follow.slot(&recording("t1"))), (FollowStep::Nothing, Slot::Taken));
    }

    /// It keeps running, and the next meeting's banner asks about both.
    #[test]
    fn a_take_the_user_goes_on_with_doesnt_follow_the_next_meetings_call() {
        let mut follow = on_zoom();
        ended(&mut follow, NOW + 25 * MINUTE);
        follow.recording(&recording("t1"), NOW + 26 * MINUTE);
        let joined = follow.app_started(&zoom(100), Some(&review()), true, &recording("t1"), NOW + 28 * MINUTE);
        assert_eq!((joined, follow.slot(&recording("t1"))), (FollowStep::Nothing, Slot::InPerson));
        assert_eq!(follow.app_stopped(&zoom(100), &recording("t1"), NOW + 60 * MINUTE), FollowStep::Nothing);
    }

    #[test]
    fn a_meeting_in_person_is_over_at_its_scheduled_end() {
        let mut follow = in_person();
        let end = NOW + 30 * MINUTE;
        assert_eq!(follow.scheduled_end(&recording("t1")), Some(end));
        assert_eq!(follow.meeting(&recording("t1")), Some(&sync()));
        assert_eq!(follow.overdue(&recording("t1"), end - 1), None);
        assert_eq!(follow.overdue(&recording("t1"), end), Some(&sync()));
        assert_eq!(follow.overdue(&nothing_live(), end), None);
        assert_eq!(follow.overdue(&recording("t2"), end), None);
        // It was made longer.
        let longer = Meeting { ends_at: end + 15 * MINUTE, ..sync() };
        follow.update(|_| Some(longer.clone()));
        assert_eq!(follow.overdue(&recording("t1"), end), None);
        assert_eq!(follow.overdue(&recording("t1"), end + 15 * MINUTE), Some(&longer));
        // And then gone from the calendar.
        follow.update(|_| None);
        assert_eq!(follow.scheduled_end(&recording("t1")), Some(end + 15 * MINUTE));
    }

    #[test]
    fn a_call_ends_when_its_app_leaves_and_not_on_schedule() {
        let mut follow = on_zoom();
        assert_eq!(follow.scheduled_end(&recording("t1")), None);
        assert_eq!(follow.overdue(&recording("t1"), NOW + 60 * MINUTE), None);
        ended(&mut follow, NOW + 61 * MINUTE);
        assert_eq!(follow.overdue(&paused("t1"), NOW + 62 * MINUTE), None);
    }
}

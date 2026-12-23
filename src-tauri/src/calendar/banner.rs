//! The calendar banner at work: one task reads the day ahead, posts and takes
//! back the banners [`Planner`] asks for, and offers to stop a recording at its
//! meeting's scheduled end. Its logs carry counts and times only.

use std::time::Duration;

use parking_lot::Mutex;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Notify;

use super::planner::{is_banner, Around, Call, Planner, Turn};
use super::reading::Reading;
use super::stop_offer::StopOffer;
use super::up_next::Meeting;
use super::{presence, store, Calendar};
use crate::interface_language::{self, Text};
use crate::notifications::{self, Action, Authorization};
use crate::{auto_detect, commands, db, deep_link, menubar, sessions, AppState};

const NOT_THIS_SERIES: &str = "not-this-series";
/// One live take at a time, so its offer has one id.
const STOP_ID: &str = "meeting-due-to-end";
const STOP_ACTION: &str = "stop";
/// Tells the window about the offer to stop, or that it is gone.
const STOP_EVENT: &str = "meeting_due_to_end";
/// How soon to try again while a banner wouldn't be seen. Unlocking tells
/// Humla at once.
const UNSEEN: i64 = 60_000;

#[derive(Default)]
struct Banners {
    planner: Mutex<Planner>,
    reading: Mutex<Reading>,
    stop_offer: Mutex<StopOffer>,
    /// Ends the task's wait.
    something_changed: Notify,
}

/// Runs in `setup`.
pub(super) fn install(app: &AppHandle) {
    app.manage(Banners::default());
    let handle = app.clone();
    presence::observe(move || came_back(&handle));
    tauri::async_runtime::spawn(run(app.clone()));
}

fn banners(app: &AppHandle) -> Option<tauri::State<'_, Banners>> {
    app.try_state::<Banners>()
}

/// The Mac woke, or its screen was unlocked.
fn came_back(app: &AppHandle) {
    let Some(banners) = banners(app) else { return };
    {
        let mut reading = banners.reading.lock();
        if !reading.is_shut_out() && presence::is_here() {
            store::refresh();
            reading.changed(db::now_ms());
        }
    }
    banners.something_changed.notify_one();
}

/// Something the banners go by has changed.
pub(crate) fn look_again(app: &AppHandle) {
    if let Some(banners) = banners(app) {
        banners.something_changed.notify_one();
    }
}

/// The calendar has changed, or Humla's access to it.
pub(super) fn changed(app: &AppHandle) {
    if let Some(banners) = banners(app) {
        banners.reading.lock().changed(db::now_ms());
        banners.something_changed.notify_one();
    }
}

/// A read that began at `began` found `meetings` from then on, on the ones of
/// `calendars` that are on.
pub(super) fn read_meetings(app: &AppHandle, meetings: &[Meeting], calendars: &[Calendar], began: i64) {
    let Some(banners) = banners(app) else { return };
    let there: Vec<&str> = calendars.iter().map(|c| c.id.as_str()).collect();
    banners.reading.lock().done(began, true);
    let known = {
        let mut planner = banners.planner.lock();
        planner.read(meetings.to_vec(), &there, began);
        planner.meetings().to_vec()
    };
    auto_detect::update_meeting(app, &known);
}

/// Humla may not read the calendar.
pub(crate) fn shut_out(app: &AppHandle) {
    if let Some(banners) = banners(app) {
        banners.reading.lock().done(db::now_ms(), false);
        banners.planner.lock().forget_meetings();
    }
}

async fn run(app: AppHandle) {
    let Some(banners) = banners(&app) else { return };
    take_back_earlier(&app).await;
    if !commands::calendar_connected(&app) {
        shut_out(&app);
    }
    loop {
        if banners.reading.lock().due().is_some_and(|at| at <= db::now_ms()) {
            read(&app).await;
        }
        let next = turn(&app).await;
        let again = async {
            match next {
                Some(at) => tokio::time::sleep(until(at)).await,
                None => std::future::pending().await,
            }
        };
        tokio::select! {
            () = again => {}
            () = banners.something_changed.notified() => {}
        }
    }
}

/// Takes back what Humla had on screen when it quit. A meeting that is still
/// on is offered again.
async fn take_back_earlier(app: &AppHandle) {
    for id in notifications::delivered().await {
        if id == STOP_ID || is_banner(&id) {
            notifications::dismiss(app, &id);
        }
    }
}

fn until(at: i64) -> Duration {
    Duration::from_millis(u64::try_from(at - db::now_ms()).unwrap_or(0))
}

async fn read(app: &AppHandle) {
    let began = db::now_ms();
    if !commands::read_day_ahead(app).await {
        if let Some(banners) = banners(app) {
            banners.reading.lock().failed(began);
        }
    }
}

/// Posts and takes back what is due, and returns when to look again. `None`
/// means not before something changes.
async fn turn(app: &AppHandle) -> Option<i64> {
    let banners = banners(app)?;
    offer_to_stop(app, &banners);
    let mut turn = plan(app, &banners);
    let mut unseen = false;
    if !turn.offer.is_empty() || banners.stop_offer.lock().needs_banner() {
        if would_be_seen().await {
            if !banners.reading.lock().is_fresh(db::now_ms()) {
                read(app).await;
                offer_to_stop(app, &banners);
            }
            // Much can have happened while that took its time, a press included.
            turn = plan(app, &banners);
            post(app, &banners, std::mem::take(&mut turn.offer));
            // What was posted has an end to come back for.
            turn = plan(app, &banners);
        } else {
            unseen = true;
        }
    }
    let reading = banners.reading.lock().due();
    let unseen = unseen.then(|| db::now_ms() + UNSEEN);
    let scheduled_end = auto_detect::scheduled_end(app).filter(|end| *end > db::now_ms());
    [turn.next, reading, unseen, scheduled_end].into_iter().flatten().min()
}

/// What to do now, with the banners that go taken back.
fn plan(app: &AppHandle, banners: &Banners) -> Turn {
    auto_detect::follow_meeting_of_note(app);
    let (slot, recording) = auto_detect::live_recording(app);
    let calls = auto_detect::prompted_calls(app);
    let (on, silenced) = commands::banner_settings(app);
    let around = Around { slot, recording: recording.as_ref(), calls: &calls, silenced: &silenced, on };
    let turn = banners.planner.lock().turn(db::now_ms(), &around);
    for id in &turn.withdraw {
        notifications::dismiss(app, id);
    }
    turn
}

/// Whether a banner posted now would be on a screen someone can see.
async fn would_be_seen() -> bool {
    presence::is_here()
        && matches!(notifications::status().await, Authorization::Granted | Authorization::Unknown)
}

fn post(app: &AppHandle, banners: &Banners, mut offer: Vec<Meeting>) {
    offer.retain(|meeting| {
        let recorded = has_recording(app, meeting);
        if recorded {
            banners.planner.lock().recorded(meeting);
        }
        !recorded
    });
    if !offer.is_empty() {
        eprintln!("[calendar] offering {} meeting(s)", offer.len());
    }
    let locale = interface_language::for_app(app);
    let live = app.state::<AppState>().recording.lock().note_id.clone();
    let saved_first = live
        .map(|id| interface_language::saved_first(locale, &menubar::note_title(app, &id)))
        .unwrap_or_default();
    let mut chimes = !auto_detect::live_recording(app).0.is_recording();
    for meeting in &offer {
        let id = banners.planner.lock().post(meeting);
        let mut actions = vec![auto_detect::take_notes_action(app)];
        if !meeting.series.is_empty() {
            let title = Text::NotForThisSeries.get(locale).into();
            actions.push(Action { id: NOT_THIS_SERIES.into(), title });
        }
        let title = interface_language::take_notes_for(locale, &meeting.title);
        // One sound, however many come at once.
        let notify = if std::mem::take(&mut chimes) { notifications::chime_unasked } else { notifications::notify_unasked };
        notify(app, &id, &title, &saved_first, &actions);
    }

    let mut stop_offer = banners.stop_offer.lock();
    if !stop_offer.needs_banner() {
        return;
    }
    // A banner that says this recording is saved first asks the same thing.
    if let Some(overdue) = stop_offer.standing().filter(|_| offer.is_empty()) {
        let title = interface_language::due_to_end(locale, &overdue.title);
        let stop = Action { id: STOP_ACTION.into(), title: Text::StopRecording.get(locale).into() };
        let body = Text::StopRecordingQuestion.get(locale);
        notifications::notify_unasked(app, STOP_ID, &title, body, &[stop]);
    }
    stop_offer.posted();
}

/// Whether the meeting's note has a recording of it already, from before Humla
/// was opened or started by hand.
fn has_recording(app: &AppHandle, meeting: &Meeting) -> bool {
    let Some(note_id) = commands::note_of_meeting(app, meeting) else { return false };
    let Ok(app_dir) = app.path().app_data_dir() else { return false };
    let takes = sessions::resolve_sessions(&sessions::recordings_dir(&app_dir, &note_id));
    let mut began = takes.iter().filter_map(|(take, _)| sessions::began(&take.started_at));
    began.any(|at| meeting.takes_recording(at))
}

/// Shows the offer to stop in the window, or takes it back.
fn offer_to_stop(app: &AppHandle, banners: &Banners) {
    #[derive(Clone, Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Offer {
        note_id: String,
        title: String,
    }
    let overdue = auto_detect::overdue(app, db::now_ms());
    let offer = {
        let mut stop_offer = banners.stop_offer.lock();
        if !stop_offer.update(overdue) {
            return;
        }
        stop_offer.standing().map(|o| Offer { note_id: o.note_id.clone(), title: o.title.clone() })
    };
    if offer.is_none() {
        notifications::dismiss(app, STOP_ID);
    }
    let _ = app.emit(STOP_EVENT, offer);
}

/// Acts on a click if notification `id` is one of these.
pub(crate) fn pressed(app: &AppHandle, id: &str, action: Option<&str>) -> bool {
    if id == STOP_ID {
        let stops = action == Some(STOP_ACTION)
            && banners(app).is_some_and(|b| b.stop_offer.lock().standing().is_some());
        if stops {
            auto_detect::stop(app);
        } else {
            menubar::show_main_window(app);
        }
        return true;
    }
    if !is_banner(id) {
        return false;
    }
    if let Some(banners) = banners(app) {
        banners.planner.lock().press(id);
    }
    let (id, silence) = (id.to_owned(), action == Some(NOT_THIS_SERIES));
    deep_link::once_listening(app, move |app| {
        let app = app.clone();
        tauri::async_runtime::spawn(async move { answered(&app, &id, silence).await });
    });
    true
}

async fn answered(app: &AppHandle, id: &str, silence: bool) {
    let Some(banners) = banners(app) else { return };
    // The press can be what opened Humla.
    if !banners.planner.lock().knows(id) {
        read(app).await;
    }
    let meeting = banners.planner.lock().accept(id, db::now_ms());
    notifications::dismiss(app, id);
    match meeting {
        Some(meeting) if silence => {
            commands::silence_series(app, &meeting);
            super::tell_window(app);
        }
        Some(meeting) => auto_detect::take_notes_for(app, meeting),
        None if silence => {}
        None => menubar::show_main_window(app),
    }
    look_again(app);
}

/// A recording is starting, so nothing is on offer. That goes for the prompts
/// for `calls` too.
pub(crate) fn withdraw_banners(app: &AppHandle, calls: &[Call]) {
    let withdrawn = banners(app).map(|b| b.planner.lock().withdraw_all(calls));
    for id in withdrawn.into_iter().flatten() {
        notifications::dismiss(app, &id);
    }
}

/// The user is recording `meeting`, or a call of none.
pub(crate) fn recorded(app: &AppHandle, meeting: Option<&Meeting>) {
    if let Some(banners) = banners(app) {
        banners.planner.lock().chosen(meeting);
    }
}

/// The user closed notification `id` in Humla's own window.
pub(crate) fn closed(app: &AppHandle, id: &str) {
    if let Some(banners) = banners(app) {
        banners.planner.lock().closed(id);
    }
}

/// The meeting `call` belongs to.
pub(crate) fn meeting_of_call(app: &AppHandle, call: &Call) -> Option<Meeting> {
    banners(app)?.planner.lock().meeting_of_call(call).cloned()
}

/// The meeting a recording into `note_id` is of, if the note is a meeting's
/// that is on now.
pub(crate) fn meeting_of_note(app: &AppHandle, note_id: &str) -> Option<Meeting> {
    let keys = commands::event_keys(app, note_id);
    banners(app)?.planner.lock().meeting_recorded(&keys, db::now_ms()).cloned()
}

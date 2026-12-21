//! The EventKit side: macOS only, in-process through `objc2-event-kit`, one
//! long-lived store per run (#286 §5–6).

use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::ptr::NonNull;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool};
use objc2::{msg_send, MainThreadMarker};
use objc2_app_kit::{NSApplication, NSApplicationActivationPolicy};
use objc2_event_kit::{
    EKAuthorizationStatus, EKCalendarType, EKEntityType, EKEvent, EKEventAvailability,
    EKEventStatus, EKEventStore, EKEventStoreChangedNotification, EKParticipant,
    EKParticipantStatus, EKParticipantType, EKSourceType,
};
use objc2_foundation::{
    NSBundle, NSDate, NSDefaultRunLoopMode, NSError, NSNotification, NSNotificationCenter,
    NSNumber, NSOperationQueue, NSProcessInfo, NSRunLoop, NSString, NSURL,
};

use crate::calendar_ids::{self, IdCheck};
use crate::links;
use crate::model::{self, Account, Answer, Calendar, Event, Person, PersonKind, Scan};
use crate::{logbook, summary, table};

const DAY: f64 = 86_400.0;
/// How long `request` waits for the person to answer the prompt.
const ANSWER_WAIT: Duration = Duration::from_secs(120);
/// A refusal faster than this came without a prompt (#286 §1).
const NO_PROMPT_UNDER: Duration = Duration::from_millis(800);

// ---------------------------------------------------------------------------
// Status and the environment

fn authorization() -> EKAuthorizationStatus {
    // SAFETY: a class method taking a plain enum value.
    unsafe { EKEventStore::authorizationStatusForEntityType(EKEntityType::Event) }
}

fn status_name(status: EKAuthorizationStatus) -> String {
    match status.0 {
        0 => "notDetermined".to_string(),
        1 => "restricted".to_string(),
        2 => "denied".to_string(),
        3 => "fullAccess".to_string(),
        4 => "writeOnly".to_string(),
        n => format!("unknown ({n})"),
    }
}

fn has_full_access() -> bool {
    authorization().0 == EKAuthorizationStatus::FullAccess.0
}

fn os_version() -> String {
    NSProcessInfo::processInfo()
        .operatingSystemVersionString()
        .to_string()
}

fn info_value(key: &str) -> Option<Retained<AnyObject>> {
    NSBundle::mainBundle().objectForInfoDictionaryKey(&NSString::from_str(key))
}

fn info_string(key: &str) -> Option<String> {
    let value = info_value(key)?;
    let text = value.downcast::<NSString>().ok()?;
    Some(text.to_string())
}

fn info_bool(key: &str) -> Option<bool> {
    let value = info_value(key)?;
    let number = value.downcast::<NSNumber>().ok()?;
    Some(number.as_bool())
}

/// Logs who macOS will think is asking. Outside the .app, TCC asks for, and
/// records the answer against, the terminal that started the binary (#286 §3).
fn announce() {
    let bundle = NSBundle::mainBundle().bundleIdentifier();
    match bundle {
        // The build number changes with every `./run.sh build`.
        Some(id) => say!(
            "bundle: {id}, build {}",
            info_string("CFBundleVersion").unwrap_or_else(|| "?".into())
        ),
        None => say!(
            "not inside an app bundle: macOS will ask for, and record the answer against, the terminal. Use ./run.sh, which launches the .app with `open`."
        ),
    }
    let usage = info_value("NSCalendarsFullAccessUsageDescription").is_some();
    let agent = info_bool("LSUIElement").unwrap_or(false);
    say!(
        "macOS {}; usage key in Info.plist: {}; {}",
        os_version(),
        if usage { "yes" } else { "no" },
        if agent {
            "agent app (no Dock icon)"
        } else {
            "Dock app"
        }
    );
    say!("status: {}", status_name(authorization()));
}

// ---------------------------------------------------------------------------
// Waiting without blocking the main queue

fn run_loop_for(run_loop: &NSRunLoop, secs: f64) {
    let until = NSDate::dateWithTimeIntervalSinceNow(secs);
    // SAFETY: a constant NSString exported by Foundation.
    let mode = unsafe { NSDefaultRunLoopMode };
    if !run_loop.runMode_beforeDate(mode, &until) {
        // Nothing attached to the run loop: it returned at once.
        std::thread::sleep(Duration::from_secs_f64(secs));
    }
}

/// Waits for a value while running the main run loop, so a completion that
/// EventKit sends to the main queue still arrives.
fn wait_for<T>(rx: &mpsc::Receiver<T>, timeout: Duration) -> Option<T> {
    let deadline = Instant::now() + timeout;
    let run_loop = NSRunLoop::currentRunLoop();
    loop {
        if let Ok(value) = rx.try_recv() {
            return Some(value);
        }
        if Instant::now() >= deadline {
            return None;
        }
        run_loop_for(&run_loop, 0.1);
    }
}

fn run_for(duration: Duration) {
    let deadline = Instant::now() + duration;
    let run_loop = NSRunLoop::currentRunLoop();
    while Instant::now() < deadline {
        run_loop_for(&run_loop, 0.25);
    }
}

/// Makes the probe a proper app before it asks, so the system prompt has an
/// app to belong to: an agent with no Dock icon, or a Dock app if it was
/// built with `--dock`.
fn present_app() {
    let Some(mtm) = MainThreadMarker::new() else {
        say!("not on the main thread: skipping AppKit");
        return;
    };
    let app = NSApplication::sharedApplication(mtm);
    let agent = info_bool("LSUIElement").unwrap_or(false);
    let policy = if agent {
        NSApplicationActivationPolicy::Accessory
    } else {
        NSApplicationActivationPolicy::Regular
    };
    let set = app.setActivationPolicy(policy);
    app.finishLaunching();
    app.activate();
    say!(
        "AppKit started as {} (policy accepted: {set})",
        if agent { "an agent app" } else { "a Dock app" }
    );
}

fn describe(error: &NSError) -> String {
    format!(
        "{} {}: {}",
        error.domain(),
        error.code(),
        error.localizedDescription()
    )
}

// ---------------------------------------------------------------------------
// Commands

pub fn status_command() -> Result<(), String> {
    announce();
    Ok(())
}

pub fn request_command() -> Result<(), String> {
    announce();
    let before = authorization();
    if before.0 != EKAuthorizationStatus::NotDetermined.0 {
        say!(
            "already answered ({}): macOS won't show the prompt again. `./run.sh reset` makes it ask again.",
            status_name(before)
        );
    }
    present_app();
    // SAFETY: plain initialiser; the store lives until the end of this function.
    let store = unsafe { EKEventStore::new() };
    let (tx, rx) = mpsc::channel::<(bool, Option<String>)>();
    let block = RcBlock::new(move |granted: Bool, error: *mut NSError| {
        // SAFETY: EventKit passes a live error or nil.
        let error = unsafe { error.as_ref() }.map(describe);
        let _ = tx.send((granted.as_bool(), error));
    });
    let asked = Instant::now();
    say!("requestFullAccessToEvents: asking");
    // SAFETY: the block is valid for the call, and EventKit copies it.
    unsafe { store.requestFullAccessToEventsWithCompletion(RcBlock::as_ptr(&block)) };
    let answer = wait_for(&rx, ANSWER_WAIT);
    let took = asked.elapsed();
    match answer {
        None => say!(
            "no answer within {} s: the prompt may still be open",
            ANSWER_WAIT.as_secs()
        ),
        Some((granted, error)) => {
            say!(
                "answer after {:.2} s: granted = {granted}",
                took.as_secs_f64()
            );
            if let Some(error) = &error {
                say!("error: {error}");
            }
            if !granted && error.is_none() && took < NO_PROMPT_UNDER {
                say!(
                    "false, with no error, in under a second: the shape of a refusal with no prompt shown. Check the usage key and the entitlement (#286 §1), or an earlier answer."
                );
            }
        }
    }
    say!("status after: {}", status_name(authorization()));
    drop(store);
    Ok(())
}

pub fn watch_command(secs: u64) -> Result<(), String> {
    announce();
    if !has_full_access() {
        say!("no full access: edits may not notify. Run `./run.sh request` first.");
    }
    // SAFETY: plain initialiser; kept until the observer is removed.
    let store = unsafe { EKEventStore::new() };
    // SAFETY: reading the store connects it to the calendar database.
    let calendars = unsafe { store.calendarsForEntityType(EKEntityType::Event) }.count();
    let started = Instant::now();
    let seen = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&seen);
    let block = RcBlock::new(move |_note: NonNull<NSNotification>| {
        let n = counter.fetch_add(1, Ordering::SeqCst) + 1;
        say!(
            "EKEventStoreChangedNotification #{n} at {:.1} s",
            started.elapsed().as_secs_f64()
        );
    });
    // Delivered on a queue of its own, so it doesn't depend on the main thread.
    let queue = NSOperationQueue::new();
    let center = NSNotificationCenter::defaultCenter();
    // SAFETY: the name is Foundation-exported constant; the observer is
    // removed below, before the block and the store are dropped.
    let token = unsafe {
        center.addObserverForName_object_queue_usingBlock(
            Some(EKEventStoreChangedNotification),
            None,
            Some(&*queue),
            &block,
        )
    };
    say!(
        "watching for {secs} s with one store ({calendars} event calendars). Edit, add or move an event in Calendar.app now."
    );
    run_for(Duration::from_secs(secs));
    let observer: &AnyObject = (*token).as_ref();
    // SAFETY: the token came from this center.
    unsafe { center.removeObserver(observer) };
    say!("done: {} notification(s)", seen.load(Ordering::SeqCst));
    drop(store);
    Ok(())
}

pub fn scan_command(days: u32, refresh: bool, out: &Path) -> Result<(), String> {
    announce();
    if !has_full_access() {
        return Err("scan needs full access: run `./run.sh request` first".into());
    }
    // SAFETY: plain initialiser; every object below is read while it lives.
    let store = unsafe { EKEventStore::new() };
    if refresh {
        // SAFETY: no arguments.
        unsafe { store.refreshSourcesIfNecessary() };
        say!("asked the accounts to sync; waiting 15 s");
        run_for(Duration::from_secs(15));
    }
    let mut scan = read(&store, days, refresh);
    scan.ids = calendar_ids::check_and_write(&scan, out)?;
    let (events_path, moved) = table::write(&scan, out)?;
    let not_invited_path = table::write_not_on_invitation(&scan, out)?;
    if let Some(moved) = moved {
        say!(
            "the previous events.csv was moved to {}",
            logbook::shown(&moved)
        );
    }
    let text = summary::render(&scan);
    let summary_path = out.join("summary.txt");
    std::fs::write(&summary_path, &text)
        .map_err(|e| format!("can't write {}: {e}", summary_path.display()))?;
    say!("{text}");
    say!(
        "wrote {}, {} and {} (titles: they stay on this Mac), and {} (counts only: paste into #289)",
        logbook::shown(&events_path),
        logbook::shown(&not_invited_path),
        logbook::shown(&out.join("calendars.json")),
        logbook::shown(&summary_path)
    );
    drop(store);
    Ok(())
}

// ---------------------------------------------------------------------------
// Reading the store

fn date(secs: f64) -> Retained<NSDate> {
    NSDate::dateWithTimeIntervalSince1970(secs)
}

fn ns_to_string(value: Option<Retained<NSString>>) -> Option<String> {
    value.map(|s| s.to_string())
}

fn source_kind(kind: EKSourceType) -> &'static str {
    match kind.0 {
        0 => "local",
        1 => "exchange",
        2 => "caldav",
        3 => "mobileme",
        4 => "subscribed",
        5 => "birthdays",
        _ => "other",
    }
}

fn calendar_kind(kind: EKCalendarType) -> &'static str {
    match kind.0 {
        0 => "local",
        1 => "caldav",
        2 => "exchange",
        3 => "subscription",
        4 => "birthday",
        _ => "other",
    }
}

/// A coarse provider from the account's title, never the title itself.
fn provider(kind: &str, title: &str) -> &'static str {
    let t = title.to_lowercase();
    if t.contains("icloud") {
        "icloud"
    } else if t.contains("google") || t.contains("gmail") {
        "google"
    } else if ["outlook", "office", "microsoft", "hotmail", "live.com"]
        .iter()
        .any(|w| t.contains(w))
    {
        "microsoft"
    } else {
        match kind {
            "exchange" => "exchange",
            "local" => "on my mac",
            "subscribed" => "subscription",
            "birthdays" => "birthdays",
            _ => "unknown",
        }
    }
}

fn availability_name(value: EKEventAvailability) -> &'static str {
    match value.0 {
        -1 => "not supported",
        0 => "busy",
        1 => "free",
        2 => "tentative",
        3 => "unavailable",
        _ => "other",
    }
}

fn status_of(value: EKEventStatus) -> &'static str {
    match value.0 {
        0 => "none",
        1 => "confirmed",
        2 => "tentative",
        3 => "canceled",
        _ => "other",
    }
}

fn answer_of(status: EKParticipantStatus) -> Answer {
    match status.0 {
        1 => Answer::Pending,
        2 => Answer::Accepted,
        3 => Answer::Declined,
        4 => Answer::Tentative,
        5 => Answer::Delegated,
        6 => Answer::Completed,
        7 => Answer::InProcess,
        _ => Answer::Unknown,
    }
}

/// A participant's address, lowercased. `URL` is declared non-null, so it is
/// read through `msg_send!` as optional: a nil from an odd account would
/// otherwise abort the scan.
fn participant_url(participant: &EKParticipant) -> Option<String> {
    // SAFETY: `URL` takes no arguments and returns an NSURL or nil.
    let url: Option<Retained<NSURL>> = unsafe { msg_send![participant, URL] };
    url.and_then(|u| u.absoluteString())
        .map(|s| s.to_string().to_lowercase())
}

fn person_kind(kind: EKParticipantType) -> PersonKind {
    match kind.0 {
        k if k == EKParticipantType::Person.0 => PersonKind::Person,
        k if k == EKParticipantType::Room.0 => PersonKind::Room,
        k if k == EKParticipantType::Resource.0 => PersonKind::Resource,
        k if k == EKParticipantType::Group.0 => PersonKind::Group,
        _ => PersonKind::Unknown,
    }
}

fn person(participant: &EKParticipant) -> Person {
    // SAFETY: plain getters on a live participant.
    unsafe {
        Person {
            url: participant_url(participant),
            name: ns_to_string(participant.name()),
            me: participant.isCurrentUser(),
            kind: person_kind(participant.participantType()),
            answer: answer_of(participant.participantStatus()),
        }
    }
}

/// An event's title. `title` is declared non-null, but an event with no
/// subject can come back nil, so it is read as optional, like the URL above.
fn event_title(event: &EKEvent) -> String {
    // SAFETY: `title` takes no arguments and returns an NSString or nil.
    let title: Option<Retained<NSString>> = unsafe { msg_send![event, title] };
    title.map(|t| t.to_string()).unwrap_or_default()
}

struct Catalog {
    accounts: Vec<Account>,
    calendars: Vec<Calendar>,
    by_identifier: HashMap<String, usize>,
}

fn catalog(store: &EKEventStore) -> Catalog {
    // SAFETY: plain getters on live objects throughout.
    let found = unsafe { store.calendarsForEntityType(EKEntityType::Event) };
    struct Raw {
        identifier: String,
        title: String,
        kind: &'static str,
        read_only: bool,
        subscribed: bool,
        source: Option<(String, &'static str, &'static str, bool)>,
    }
    let mut raws = Vec::new();
    for calendar in found.iter() {
        let source = unsafe { calendar.source() }.map(|s| {
            let kind = source_kind(unsafe { s.sourceType() });
            let title = unsafe { s.title() }.to_string();
            (
                unsafe { s.sourceIdentifier() }.to_string(),
                kind,
                provider(kind, &title),
                unsafe { s.isDelegate() },
            )
        });
        raws.push(Raw {
            identifier: unsafe { calendar.calendarIdentifier() }.to_string(),
            title: unsafe { calendar.title() }.to_string(),
            kind: calendar_kind(unsafe { calendar.r#type() }),
            read_only: !unsafe { calendar.allowsContentModifications() },
            subscribed: unsafe { calendar.isSubscribed() },
            source,
        });
    }

    // Accounts numbered within their type, in a stable order.
    let mut sources: BTreeMap<(&'static str, String), (&'static str, bool)> = BTreeMap::new();
    for raw in &raws {
        if let Some((id, kind, provider, delegate)) = &raw.source {
            sources.insert((*kind, id.clone()), (*provider, *delegate));
        }
    }
    let mut accounts = Vec::new();
    let mut account_index = HashMap::new();
    let mut numbers: HashMap<&str, u32> = HashMap::new();
    for ((kind, id), (provider, delegate)) in sources {
        let n = numbers.entry(kind).or_default();
        *n += 1;
        account_index.insert(id, accounts.len());
        accounts.push(Account {
            kind,
            provider,
            label: format!("{kind} {n}"),
            delegate,
            calendars: 0,
            events_around: 0,
            newest_change: None,
            newest_created: None,
        });
    }

    raws.sort_by(|a, b| {
        let account = |r: &Raw| {
            r.source
                .as_ref()
                .and_then(|s| account_index.get(&s.0).copied())
        };
        (account(a), &a.title).cmp(&(account(b), &b.title))
    });
    let mut calendars = Vec::new();
    let mut by_identifier = HashMap::new();
    for raw in raws {
        let account = raw
            .source
            .as_ref()
            .and_then(|s| account_index.get(&s.0).copied());
        if let Some(a) = account {
            accounts[a].calendars += 1;
        }
        by_identifier.insert(raw.identifier.clone(), calendars.len());
        calendars.push(Calendar {
            identifier: raw.identifier,
            title: raw.title,
            account,
            kind: raw.kind,
            read_only: raw.read_only,
            subscribed: raw.subscribed,
        });
    }
    Catalog {
        accounts,
        calendars,
        by_identifier,
    }
}

fn calendar_of(event: &EKEvent, catalog: &Catalog) -> Option<usize> {
    // SAFETY: plain getters on a live event.
    let calendar = unsafe { event.calendar() }?;
    let identifier = unsafe { calendar.calendarIdentifier() }.to_string();
    catalog.by_identifier.get(&identifier).copied()
}

fn secs(date: &NSDate) -> i64 {
    date.timeIntervalSince1970().floor() as i64
}

fn read_event(event: &EKEvent, catalog: &Catalog) -> Event {
    // SAFETY: plain getters on a live event and its participants.
    unsafe {
        let start = secs(&event.startDate());
        let end = secs(&event.endDate());
        let status = event.status();
        let attendees: Vec<Person> = event
            .attendees()
            .map(|list| list.iter().map(|p| person(&p)).collect())
            .unwrap_or_default();
        let organizer = event.organizer().map(|o| person(&o));
        let counted = model::people(&attendees, organizer.as_ref());
        let calendar = calendar_of(event, catalog);
        let known = calendar.and_then(|c| catalog.calendars.get(c));
        let delegate = known
            .and_then(|c| c.account)
            .and_then(|a| catalog.accounts.get(a))
            .is_some_and(|a| a.delegate);
        let editable = known.is_some_and(|c| !c.read_only && !c.subscribed);

        let location = ns_to_string(event.location());
        let notes = ns_to_string(event.notes());
        let url = event
            .URL()
            .and_then(|u| u.absoluteString())
            .map(|s| s.to_string());
        let hits = links::detect(url.as_deref(), location.as_deref(), notes.as_deref());
        let geocoded = event
            .structuredLocation()
            .is_some_and(|place| place.geoLocation().is_some());

        Event {
            start,
            minutes: (end - start) / 60,
            all_day: event.isAllDay(),
            availability: availability_name(event.availability()),
            status: status_of(status),
            cancelled: status.0 == EKEventStatus::Canceled.0,
            calendar,
            title: event_title(event),
            answer: counted.answer,
            others: counted.others,
            rooms: counted.rooms,
            resources: counted.resources,
            groups: counted.groups,
            location: location.is_some_and(|l| !l.trim().is_empty()),
            geocoded,
            hits,
            recurring: event.hasRecurrenceRules(),
            detached: event.isDetached(),
            copies: 1,
            repeat: false,
            delegate,
            editable,
            attendees: counted.attendees,
            me_attendee: counted.me_attendee,
            me_organizer: counted.me_organizer,
            organizer: counted.organizer,
            external_id: ns_to_string(event.calendarItemExternalIdentifier()),
            occurrence: event.occurrenceDate().map(|d| secs(&d)),
        }
    }
}

fn query(store: &EKEventStore, from: f64, to: f64) -> (Vec<Retained<EKEvent>>, f64) {
    // SAFETY: a predicate built by this store, over every calendar.
    unsafe {
        let predicate =
            store.predicateForEventsWithStartDate_endDate_calendars(&date(from), &date(to), None);
        let timer = Instant::now();
        let found = store.eventsMatchingPredicate(&predicate);
        let took = timer.elapsed().as_secs_f64();
        (found.to_vec(), took)
    }
}

fn read(store: &EKEventStore, days: u32, refreshed: bool) -> Scan {
    let now_date = NSDate::now();
    let now = now_date.timeIntervalSince1970();
    let mut catalog = catalog(store);

    // The window: events that started in the last `days` days.
    let from = now - f64::from(days) * DAY;
    let (found, query_secs) = query(store, from, now);
    let in_window: Vec<&Retained<EKEvent>> = found
        .iter()
        .filter(|e| {
            // SAFETY: a plain getter on a live event.
            let start = unsafe { e.startDate() };
            let start = secs(&start) as f64;
            start >= from && start <= now
        })
        .collect();
    let mut events: Vec<Event> = in_window.iter().map(|e| read_event(e, &catalog)).collect();
    model::mark_copies(&mut events);

    // Four weeks either side of now: how fresh each account looks (#287 §6).
    let (around, around_secs) = query(store, now - 28.0 * DAY, now + 28.0 * DAY);
    let mut google_uids = vec![0_u32; catalog.accounts.len()];
    for event in &around {
        let Some(account) = calendar_of(event, &catalog)
            .and_then(|c| catalog.calendars.get(c))
            .and_then(|c| c.account)
        else {
            continue;
        };
        // SAFETY: plain getters on a live event.
        let (changed, created, external) = unsafe {
            (
                event.lastModifiedDate().map(|d| secs(&d)),
                event.creationDate().map(|d| secs(&d)),
                ns_to_string(event.calendarItemExternalIdentifier()),
            )
        };
        if external.is_some_and(|id| id.to_lowercase().contains("@google.com")) {
            google_uids[account] += 1;
        }
        let entry = &mut catalog.accounts[account];
        entry.events_around += 1;
        entry.newest_change = entry.newest_change.max(changed);
        entry.newest_created = entry.newest_created.max(created);
    }
    for (account, google) in catalog.accounts.iter_mut().zip(google_uids) {
        account.provider = model::provider_from_uids(
            account.provider,
            account.kind,
            google,
            account.events_around,
        );
    }

    Scan {
        days,
        now: now.floor() as i64,
        os: os_version(),
        access: status_name(authorization()),
        query_secs,
        around_secs,
        refreshed,
        accounts: catalog.accounts,
        calendars: catalog.calendars,
        events,
        ids: IdCheck::NotChecked,
    }
}

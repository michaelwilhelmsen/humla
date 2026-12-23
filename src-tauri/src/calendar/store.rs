//! Every EventKit call. Its objects aren't `Send`, so one thread owns the
//! app's only `EKEventStore`: it is sent work, and plain values come back.

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::ptr::NonNull;
use std::sync::{mpsc, LazyLock};
use std::time::Duration;

use block2::RcBlock;
use objc2::msg_send;
use objc2::rc::{autoreleasepool, Retained};
use objc2::runtime::Bool;
use objc2_event_kit::{
    EKAuthorizationStatus, EKCalendar, EKCalendarItem, EKCalendarType, EKEntityType, EKEvent,
    EKEventStatus, EKEventStore, EKEventStoreChangedNotification, EKParticipant,
    EKParticipantStatus, EKParticipantType,
};
use objc2_foundation::{
    NSArray, NSDate, NSError, NSNotification, NSNotificationCenter, NSString, NSURL,
};

use super::details::{Contact, Invitation};
use super::event::{occurrence_key, series, Answer, Event, Guest, Rights};
use super::switches::Kind;
use super::{links, Access, Calendar, DAY};
use crate::reply::{reply, within};

/// How long a request waits for the user to answer macOS's prompt.
const ANSWER_WAIT: Duration = Duration::from_secs(300);
/// How long a read may take.
const READ_WAIT: Duration = Duration::from_secs(10);

type Job = Box<dyn FnOnce(&EKEventStore) + Send>;

/// The store's thread, started by the first job.
static JOBS: LazyLock<mpsc::Sender<Job>> = LazyLock::new(|| {
    let (jobs, queue) = mpsc::channel();
    let _ = std::thread::Builder::new().name("calendar".into()).spawn(move || serve(&queue));
    jobs
});

fn serve(queue: &mpsc::Receiver<Job>) {
    // SAFETY: the store is made, used and dropped on this thread.
    let store = unsafe { EKEventStore::new() };
    for job in queue {
        autoreleasepool(|_| {
            // An event deleted while it is read answers nil where EventKit
            // promises a value, and the binding panics.
            let _ = catch_unwind(AssertUnwindSafe(|| job(&store)));
        });
    }
}

async fn on_store<T: Send + 'static>(
    work: impl FnOnce(&EKEventStore) -> T + Send + 'static,
) -> Option<T> {
    let (reply, answer) = reply();
    JOBS.send(Box::new(move |store| reply.send(work(store)))).ok()?;
    within(READ_WAIT, answer).await
}

/// Without the reset, EventKit repeats its first answer, reads on after the
/// user has switched the access off, and keeps a store made without it empty.
fn access(store: &EKEventStore) -> Access {
    // SAFETY: nothing fetched from the store outlives a job.
    unsafe { store.reset() };
    status()
}

fn status() -> Access {
    // SAFETY: a class method taking a plain value.
    match unsafe { EKEventStore::authorizationStatusForEntityType(EKEntityType::Event) } {
        EKAuthorizationStatus::NotDetermined => Access::NotDetermined,
        EKAuthorizationStatus::Restricted => Access::Restricted,
        EKAuthorizationStatus::Denied => Access::Denied,
        EKAuthorizationStatus::FullAccess => Access::Granted,
        EKAuthorizationStatus::WriteOnly => Access::WriteOnly,
        _ => Access::Unknown,
    }
}

pub(super) async fn request() {
    let (reply, answer) = reply();
    let asked = on_store(move |store| {
        let handler = RcBlock::new(move |_granted: Bool, _error: *mut NSError| reply.send(()));
        // SAFETY: EventKit copies the block, which owns all it uses.
        unsafe { store.requestFullAccessToEventsWithCompletion(RcBlock::as_ptr(&handler)) };
    });
    if asked.await.is_some() {
        within(ANSWER_WAIT, answer).await;
    }
}

/// Has macOS fetch what is new from the accounts, where that is due. What it
/// finds is reported as a change.
pub(super) fn refresh() {
    let _ = JOBS.send(Box::new(|store| {
        // SAFETY: the store is used on its own thread.
        unsafe { store.refreshSourcesIfNecessary() };
    }));
}

/// Calls `changed` whenever the calendar or Humla's access to it changes, for
/// the life of the process.
pub(super) fn observe(changed: impl Fn() + Send + Sync + 'static) {
    let handler = RcBlock::new(move |_: NonNull<NSNotification>| changed());
    // SAFETY: the name is EventKit's own, and the block can run on any thread.
    let observer = unsafe {
        NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
            Some(EKEventStoreChangedNotification),
            None,
            None,
            &handler,
        )
    };
    std::mem::forget(observer);
}

pub(super) async fn current_access() -> Option<Access> {
    on_store(access).await
}

/// The calendars, or the access that keeps Humla from them.
pub(super) async fn calendars() -> Option<Result<Vec<Calendar>, Access>> {
    on_store(|store| match access(store) {
        Access::Granted => {
            // SAFETY: a plain getter.
            let found = unsafe { store.calendarsForEntityType(EKEntityType::Event) };
            Ok(found.iter().map(|c| calendar(&c)).collect())
        }
        missing => Err(missing),
    })
    .await
}

/// The events on `calendars` at any time between `from` and `to`, in epoch
/// milliseconds.
pub(super) async fn events(calendars: Vec<Calendar>, from: i64, to: i64) -> Option<Vec<Event>> {
    on_store(move |store| {
        search(store, &calendars, from, to).iter().filter_map(|e| event(e, &calendars)).collect()
    })
    .await
}

/// The copies on `calendars` of the occurrence that goes by `keys`, last known
/// to start at `starts_at`. The same one can be there twice.
pub(super) async fn invitations(
    calendars: Vec<Calendar>,
    keys: Vec<String>,
    starts_at: i64,
) -> Option<Vec<Invitation>> {
    on_store(move |store| {
        let around = |days| search(store, &calendars, starts_at - days * DAY, starts_at + days * DAY);
        let copies = |found: Vec<Retained<EKEvent>>| -> Vec<Invitation> {
            let copy = |e: &Retained<EKEvent>| {
                Some(invitation(e, event(e, &calendars).filter(|e| keys.contains(&e.key))?))
            };
            found.iter().filter_map(copy).collect()
        };
        let mut found = around(1);
        found.extend(keys.iter().flat_map(|key| with_identifier(store, key)));
        let near = copies(found);
        // A moved occurrence may not carry the identifier it is looked up by.
        if near.is_empty() { copies(around(31)) } else { near }
    })
    .await
}

fn search(store: &EKEventStore, calendars: &[Calendar], from: i64, to: i64) -> Vec<Retained<EKEvent>> {
    let wanted: Vec<Retained<EKCalendar>> = calendars
        .iter()
        // SAFETY: looks a calendar up by a string.
        .filter_map(|c| unsafe { store.calendarWithIdentifier(&NSString::from_str(&c.id)) })
        .collect();
    // EventKit takes an empty list as every calendar.
    if wanted.is_empty() {
        return Vec::new();
    }
    // SAFETY: the predicate is this store's own. The search can answer nil.
    let found: Option<Retained<NSArray<EKEvent>>> = unsafe {
        let predicate = store.predicateForEventsWithStartDate_endDate_calendars(
            &date(from),
            &date(to),
            Some(&NSArray::from_retained_slice(&wanted)),
        );
        msg_send![store, eventsMatchingPredicate: &*predicate]
    };
    found.iter().flat_map(|f| f.iter()).collect()
}

/// One-off events and edited occurrences are found by their identifier. For a
/// series it finds the first occurrence.
fn with_identifier(store: &EKEventStore, id: &str) -> Vec<Retained<EKEvent>> {
    // SAFETY: looks events up by a string. The answer can be nil.
    let found: Option<Retained<NSArray<EKCalendarItem>>> =
        unsafe { msg_send![store, calendarItemsWithExternalIdentifier: &*NSString::from_str(id)] };
    found.iter().flat_map(|f| f.iter()).filter_map(|item| item.downcast().ok()).collect()
}

fn date(ms: i64) -> Retained<NSDate> {
    NSDate::dateWithTimeIntervalSince1970(ms as f64 / 1000.0)
}

fn epoch_ms(date: &NSDate) -> i64 {
    (date.timeIntervalSince1970() * 1000.0).round() as i64
}

fn text(value: Option<Retained<NSString>>) -> Option<String> {
    value.map(|s| s.to_string())
}

/// Names EventKit declares as never nil are read as optional, here and in
/// [`event`]: one that is left out would fail the whole read.
fn calendar(calendar: &EKCalendar) -> Calendar {
    // SAFETY: plain getters on a live calendar, each named with the type it returns.
    unsafe {
        let title: Option<Retained<NSString>> = msg_send![calendar, title];
        let source = calendar.source();
        let rights = if source.as_ref().is_some_and(|s| s.isDelegate()) {
            Rights::Managed
        } else if calendar.allowsContentModifications() && !calendar.isSubscribed() {
            Rights::Own
        } else {
            Rights::ReadOnly
        };
        let kind = match calendar.r#type() {
            EKCalendarType::Local => Kind::Local,
            EKCalendarType::CalDAV => Kind::Caldav,
            EKCalendarType::Exchange => Kind::Exchange,
            EKCalendarType::Subscription => Kind::Subscription,
            EKCalendarType::Birthday => Kind::Birthday,
            _ => Kind::Other,
        };
        let account: Option<Retained<NSString>> = source.as_ref().and_then(|s| msg_send![&**s, title]);
        Calendar {
            id: calendar.calendarIdentifier().to_string(),
            title: text(title).unwrap_or_default(),
            kind,
            account: text(account).unwrap_or_default(),
            account_id: text(source.map(|s| s.sourceIdentifier())).unwrap_or_default(),
            rights,
        }
    }
}

/// An event without its times is skipped.
fn event(event: &EKEvent, calendars: &[Calendar]) -> Option<Event> {
    // SAFETY: plain getters on a live event, each named with the type it returns.
    unsafe {
        let id = event.calendar()?.calendarIdentifier().to_string();
        let calendar = calendars.iter().find(|c| c.id == id)?;
        let title: Option<Retained<NSString>> = msg_send![event, title];
        let start: Option<Retained<NSDate>> = msg_send![event, startDate];
        let end: Option<Retained<NSDate>> = msg_send![event, endDate];
        let url: Option<Retained<NSURL>> = event.URL();
        let texts = [
            text(url.and_then(|u| u.absoluteString())),
            text(event.location()),
            text(event.notes()),
        ];
        let external = text(event.calendarItemExternalIdentifier())
            .filter(|id| !id.is_empty())
            .unwrap_or_else(|| event.calendarItemIdentifier().to_string());
        let recurring = event.hasRecurrenceRules() || event.isDetached();
        let (start, end) = (start?, end?);
        let slot = event.occurrenceDate().unwrap_or_else(|| start.clone());
        Some(Event {
            key: occurrence_key(&external, recurring, epoch_ms(&slot).div_euclid(1000)),
            series: recurring.then(|| series(&external).to_owned()),
            calendar: id,
            title: text(title).unwrap_or_default(),
            starts_at: epoch_ms(&start),
            ends_at: epoch_ms(&end),
            all_day: event.isAllDay(),
            cancelled: event.status() == EKEventStatus::Canceled,
            guests: event.attendees().iter().flat_map(|a| a.iter()).map(|p| guest(&p)).collect(),
            organized_by_me: event.organizer().map(|o| o.isCurrentUser()),
            call: links::call(texts.iter().flatten().map(String::as_str)),
            rights: calendar.rights,
            changed_at: [event.lastModifiedDate(), event.creationDate()]
                .iter()
                .flatten()
                .map(|d| epoch_ms(d))
                .max(),
        })
    }
}

/// Who is on `found`, read as `event`, and what is written in it.
fn invitation(found: &EKEvent, event: Event) -> Invitation {
    // SAFETY: plain getters on a live event.
    unsafe {
        Invitation {
            event,
            guests: found.attendees().iter().flat_map(|a| a.iter()).map(|p| contact(&p)).collect(),
            organizer: found.organizer().map(|p| contact(&p)),
            url: text(found.URL().and_then(|u| u.absoluteString())),
            location: text(found.location()),
            notes: text(found.notes()),
        }
    }
}

fn contact(participant: &EKParticipant) -> Contact {
    // SAFETY: plain getters on a live participant, the link named with the type
    // it returns.
    unsafe {
        let url: Option<Retained<NSURL>> = msg_send![participant, URL];
        Contact { name: text(participant.name()), url: text(url.and_then(|u| u.absoluteString())) }
    }
}

fn guest(participant: &EKParticipant) -> Guest {
    // SAFETY: plain getters on a live participant.
    unsafe {
        let kind = participant.participantType();
        Guest {
            me: participant.isCurrentUser(),
            place: kind == EKParticipantType::Room || kind == EKParticipantType::Resource,
            answer: match participant.participantStatus() {
                EKParticipantStatus::Accepted => Answer::Accepted,
                EKParticipantStatus::Declined => Answer::Declined,
                _ => Answer::Open,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use objc2::runtime::AnyObject;

    use super::*;

    /// EventKit goes on giving the answer its connection keeps after the user
    /// has switched the access off or on.
    #[tokio::test]
    async fn every_read_asks_for_the_access_again() {
        let answer = || async { calendars().await.unwrap().err().unwrap_or(Access::Granted) };
        let now = answer().await;
        let old = match now {
            Access::Granted => EKAuthorizationStatus::Denied,
            _ => EKAuthorizationStatus::FullAccess,
        };
        let repeated = on_store(move |store| {
            // SAFETY: a private getter, and a private field of the size the
            // encoding check in `load_ptr` asks for.
            unsafe {
                let connection: Retained<AnyObject> = msg_send![store, connection];
                let kept = connection.class().instance_variable(c"_eventAuthorization")?;
                *kept.load_ptr::<isize>(&connection) = old.0;
            }
            Some(status())
        });
        // Without the field there is nothing to plant an old answer in.
        let Some(repeated) = repeated.await.unwrap() else { return };
        assert_ne!(repeated, now);
        assert_eq!(answer().await, now);
    }
}

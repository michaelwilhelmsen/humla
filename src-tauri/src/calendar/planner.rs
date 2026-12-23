//! When the calendar banner comes and goes, and which meeting a call belongs
//! to (#298). Every time is wall-clock, in epoch milliseconds: a timer stands
//! still while the Mac sleeps.

use std::collections::BTreeMap;

use super::silence::{is_silenced, Silenced};
use super::up_next::Meeting;

const MINUTE: i64 = 60_000;
/// How long before its start a meeting is offered.
const LEAD: i64 = MINUTE;
/// A call belongs to a meeting when its app takes the microphone from this
/// long before the start.
const CALL_BEFORE: i64 = 10 * MINUTE;
/// And to this long after it.
const CALL_AFTER: i64 = 15 * MINUTE;
/// How much of a meeting a recording started by hand has to cover to count as
/// that meeting's, and not as a test or a memo.
const BY_HAND: i64 = 5 * MINUTE;
/// How long after its end a meeting is remembered. Its call can go on.
const REMEMBER: i64 = 24 * 60 * MINUTE;

impl Meeting {
    /// Whether `call` is on time for this meeting.
    pub(crate) fn takes_call(&self, call: &Call) -> bool {
        let late = self.starts_at + CALL_AFTER;
        let latest = if call.is_older { late.max(self.ends_at) } else { late };
        (self.starts_at - CALL_BEFORE..=latest).contains(&call.since)
    }

    /// Whether a recording begun at `began` can be of this meeting, on now.
    pub(crate) fn takes_recording(&self, began: i64) -> bool {
        began >= self.starts_at - CALL_BEFORE
    }
}

/// A meeting app on the microphone.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Call {
    /// When the app took it, as far as Humla knows.
    pub since: i64,
    /// The app had it already when Humla first looked, at `since`.
    pub is_older: bool,
    /// Whether the app still has it.
    pub on_mic: bool,
}

impl Call {
    pub(crate) fn begun(now: i64) -> Call {
        Call { since: now, is_older: false, on_mic: true }
    }
}

/// What the live recording leaves room for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Slot {
    /// Nothing is recording.
    Free,
    /// Humla has paused the recording, since its call ended or the Mac slept.
    Paused,
    /// It follows no call, so nothing says when its meeting is over.
    InPerson,
    /// It is of no known meeting, and was started by hand at this time.
    ByHand(i64),
    /// A call is being recorded, or something is starting, being saved or
    /// being imported.
    Taken,
}

impl Slot {
    fn offers_from(self, meeting: &Meeting) -> Option<i64> {
        match self {
            Slot::Free | Slot::Paused => Some(meeting.starts_at - LEAD),
            Slot::InPerson | Slot::ByHand(_) => Some(meeting.starts_at),
            Slot::Taken => None,
        }
    }

    /// Whether a sound made now could end up in a recording.
    pub(crate) fn is_recording(self) -> bool {
        !matches!(self, Slot::Free | Slot::Paused)
    }
}

/// What decides about the banners besides the meetings.
#[derive(Clone, Copy)]
pub(crate) struct Around<'a> {
    pub slot: Slot,
    /// The meeting being recorded, if that is known.
    pub recording: Option<&'a Meeting>,
    /// The calls that meeting detection has a prompt up for.
    pub calls: &'a [Call],
    pub silenced: &'a [Silenced],
    /// The user has the banner switched on.
    pub on: bool,
}

impl Around<'_> {
    /// From when the live recording counts as `meeting`'s, if it does.
    fn recorded_from(&self, meeting: &Meeting) -> Option<i64> {
        match self.slot {
            _ if self.recording.is_some_and(|own| own.is(meeting)) => Some(meeting.starts_at - CALL_BEFORE),
            Slot::ByHand(began) if meeting.takes_recording(began) => Some(meeting.starts_at.max(began) + BY_HAND),
            _ => None,
        }
    }
}

/// What to do now.
#[derive(Default)]
#[cfg_attr(test, derive(Debug, PartialEq))]
pub(crate) struct Turn {
    /// The banners to take back, by notification id.
    pub withdraw: Vec<String>,
    /// The meetings to offer, as soon as a banner would be seen.
    pub offer: Vec<Meeting>,
    /// When to look again.
    pub next: Option<i64>,
}

#[derive(Default)]
pub(crate) struct Planner {
    /// Silenced ones included, since a call still belongs to them.
    meetings: Vec<Meeting>,
    /// Offered or recorded, at the time they had then: a meeting that moves is
    /// offered again.
    offered: Vec<Meeting>,
    /// Whose banner or prompt was taken back before anyone answered it, for a
    /// prompt for their call or for a recording: offered again when that is
    /// over, unless the user chose to record something else.
    made_way: Vec<Meeting>,
    /// The banners on screen, by notification id.
    shown: BTreeMap<String, Meeting>,
    /// The banners pressed and not answered yet, by notification id.
    pressed: Vec<String>,
}

impl Planner {
    /// Takes in the meetings on now and to come, from the calendars that are
    /// on. `there` is every calendar in the store: one that is missing can be
    /// back in a moment, so its meetings stay as they were.
    pub(crate) fn read(&mut self, meetings: Vec<Meeting>, there: &[&str], now: i64) {
        let stays = |old: &Meeting| {
            let is_over = old.ends_at <= now;
            let is_missing = old.calendars.iter().any(|id| !there.contains(&id.as_str()));
            (if is_over { old.ends_at + REMEMBER > now } else { is_missing })
                && !meetings.iter().any(|m| m.is(old))
        };
        let kept: Vec<Meeting> = self.meetings.drain(..).filter(stays).collect();
        self.meetings = meetings;
        self.meetings.extend(kept);
        for list in [&mut self.offered, &mut self.made_way] {
            list.retain(|m| m.ends_at + REMEMBER > now);
        }
    }

    /// Humla may no longer read the calendar.
    pub(crate) fn forget_meetings(&mut self) {
        self.meetings.clear();
    }

    pub(crate) fn meetings(&self) -> &[Meeting] {
        &self.meetings
    }

    pub(crate) fn turn(&mut self, now: i64, around: &Around) -> Turn {
        let calls: Vec<(Call, Meeting)> = around
            .calls
            .iter()
            .filter_map(|call| Some((*call, self.meeting_of_call(call)?.clone())))
            .collect();
        let call_of = |m: &Meeting| calls.iter().find(|(_, of)| of.is(m)).map(|(call, _)| *call);
        let is_wanted = |m: &Meeting| around.on && !is_silenced(m, around.silenced);

        let mut turn = Turn::default();
        let mut look_again = |at: i64| turn.next = Some(turn.next.map_or(at, |next| next.min(at)));
        let meetings = &self.meetings;
        let mut goes = |shown: &Meeting| {
            let meeting = meetings.iter().find(|m| is_same_time(m, shown));
            match meeting {
                Some(m) if m.ends_at > now && is_wanted(m) && call_of(m).is_none() => look_again(m.ends_at),
                _ => return true,
            }
            false
        };
        let gone: Vec<(String, Meeting)> = self.shown.extract_if(.., |_, m| goes(m)).collect();
        for (id, meeting) in gone {
            if call_of(&meeting).is_some() {
                self.make_way(meeting);
            }
            turn.withdraw.push(id);
        }
        let (mut offer, mut needs_none) = (Vec::new(), Vec::new());
        for meeting in &self.meetings {
            let had_banner = self.was_offered(meeting) || self.was_pressed(meeting);
            if meeting.ends_at <= now || !is_wanted(meeting) || had_banner {
                continue;
            }
            if let Some(from) = around.recorded_from(meeting) {
                if from > now {
                    look_again(from);
                } else {
                    needs_none.push(meeting.clone());
                }
                continue;
            }
            let Some(due) = around.slot.offers_from(meeting) else { continue };
            match call_of(meeting) {
                _ if due > now => look_again(due),
                None => offer.push(meeting.clone()),
                Some(_) if meeting.starts_at > now => look_again(meeting.starts_at),
                // In the call as the meeting is on, so the call's prompt was its.
                Some(call) if call.on_mic => needs_none.push(meeting.clone()),
                Some(_) => {}
            }
        }
        // A press can start a recording, which takes every banner back.
        if self.pressed.is_empty() {
            turn.offer = offer;
        }
        for meeting in needs_none {
            self.recorded(&meeting);
        }
        turn
    }

    /// `meeting` gets a banner now, under the id returned.
    pub(crate) fn post(&mut self, meeting: &Meeting) -> String {
        let id = banner_id(meeting);
        self.shown.insert(id.clone(), meeting.clone());
        self.recorded(meeting);
        id
    }

    /// `meeting` needs no banner any more: it has a recording.
    pub(crate) fn recorded(&mut self, meeting: &Meeting) {
        if !self.was_offered(meeting) {
            self.offered.push(meeting.clone());
        }
    }

    /// The user is recording `meeting`, or a call of none, and chose it over
    /// those that made way.
    pub(crate) fn chosen(&mut self, meeting: Option<&Meeting>) {
        for meeting in std::mem::take(&mut self.made_way).iter().chain(meeting) {
            self.recorded(meeting);
        }
    }

    /// What `meeting` had on screen goes, and it can be offered again.
    fn make_way(&mut self, meeting: Meeting) {
        for list in [&mut self.offered, &mut self.made_way] {
            list.retain(|m| !is_same_time(m, &meeting));
        }
        self.made_way.push(meeting);
    }

    fn was_offered(&self, meeting: &Meeting) -> bool {
        self.offered.iter().any(|m| is_same_time(m, meeting))
    }

    fn was_pressed(&self, meeting: &Meeting) -> bool {
        self.pressed.iter().any(|id| *id == banner_id(meeting))
    }

    /// Every banner on screen, to take back as a recording starts. The prompts
    /// for `calls` are taken back with them.
    pub(crate) fn withdraw_all(&mut self, calls: &[Call]) -> Vec<String> {
        let (ids, mut meetings): (Vec<String>, Vec<Meeting>) = std::mem::take(&mut self.shown).into_iter().unzip();
        let prompted = calls.iter().filter_map(|call| self.meeting_of_call(call));
        meetings.extend(prompted.filter(|m| self.was_offered(m)).cloned());
        for meeting in meetings {
            self.make_way(meeting);
        }
        ids
    }

    /// The user closed banner `id`, which answers it.
    pub(crate) fn closed(&mut self, id: &str) {
        self.shown.remove(id);
    }

    /// Banner `id` was pressed. Nothing is offered before [`Self::accept`]
    /// answers, which can wait for the window to open.
    pub(crate) fn press(&mut self, id: &str) {
        self.pressed.push(id.to_owned());
    }

    /// Whether banner `id` is of a meeting read since Humla was opened.
    pub(crate) fn knows(&self, id: &str) -> bool {
        self.shown.contains_key(id) || self.meetings.iter().any(|m| banner_id(m) == id)
    }

    /// The meeting banner `id` offered, once. A banner can be older than this
    /// process, and then its meeting has to be on still.
    pub(crate) fn accept(&mut self, id: &str, now: i64) -> Option<Meeting> {
        self.pressed.retain(|pressed| pressed != id);
        let shown = self.shown.remove(id);
        let meeting = self.meetings.iter().find(|m| match &shown {
            Some(shown) => m.is(shown),
            None => banner_id(m) == id && m.ends_at > now && !self.was_offered(m),
        });
        let meeting = meeting.cloned().or(shown)?;
        self.recorded(&meeting);
        Some(meeting)
    }

    /// The meeting a recording going on at `now` is of, going by the keys its
    /// note is tied to.
    pub(crate) fn meeting_recorded(&self, keys: &[String], now: i64) -> Option<&Meeting> {
        let is_on = |m: &Meeting| (m.starts_at - CALL_BEFORE..m.ends_at).contains(&now);
        self.meetings.iter().find(|m| m.goes_by(keys) && is_on(m))
    }

    /// The meeting `call` belongs to. One found going on is sooner of a meeting
    /// that is on than of the next.
    pub(crate) fn meeting_of_call(&self, call: &Call) -> Option<&Meeting> {
        let is_next = |m: &Meeting| call.is_older && m.starts_at > call.since;
        let apart = |m: &Meeting| (m.starts_at - call.since).abs();
        self.meetings
            .iter()
            .filter(|m| m.takes_call(call))
            .min_by_key(|m| (is_next(m), !m.mine, apart(m), m.starts_at, m.keys.clone()))
    }
}

/// Whether the two are one meeting that hasn't moved in between.
fn is_same_time(a: &Meeting, b: &Meeting) -> bool {
    a.is(b) && a.starts_at == b.starts_at
}

const BANNER: &str = "calendar-event:";

/// The same after a restart, so a banner posted again replaces the first one.
fn banner_id(meeting: &Meeting) -> String {
    let key = meeting.keys.first().map(String::as_bytes).unwrap_or_default();
    format!("{BANNER}{}", uuid::Uuid::new_v5(&uuid::Uuid::NAMESPACE_OID, key))
}

/// Whether notification `id` is a calendar banner's.
pub(crate) fn is_banner(id: &str) -> bool {
    id.starts_with(BANNER)
}

#[cfg(test)]
mod tests {
    use super::super::silence::silence;
    use super::super::up_next::fixture::{at, standup, weekly};
    use super::*;

    const SECOND: i64 = 1000;
    const HOUR: i64 = 60 * MINUTE;
    /// Ten in the morning, when the meetings below start.
    const TEN: i64 = 10 * HOUR;

    const IDLE: Around = Around { slot: Slot::Free, recording: None, calls: &[], silenced: &[], on: true };

    fn during(slot: Slot) -> Around<'static> {
        Around { slot, ..IDLE }
    }

    fn sync() -> Meeting {
        at("sync", "Weekly sync", TEN)
    }

    fn review() -> Meeting {
        at("review", "Design review", TEN + 30 * MINUTE)
    }

    fn planned(meetings: impl IntoIterator<Item = Meeting>) -> Planner {
        let mut planner = Planner::default();
        planner.read(meetings.into_iter().collect(), &["work"], 0);
        planner
    }

    fn titles(meetings: &[Meeting]) -> Vec<&str> {
        meetings.iter().map(|m| m.title.as_str()).collect()
    }

    /// Posts what `planner` offers at `now`, and returns the banners' ids.
    fn post(planner: &mut Planner, now: i64, around: &Around) -> Vec<String> {
        let offer = planner.turn(now, around).offer;
        offer.iter().map(|m| planner.post(m)).collect()
    }

    #[test]
    fn a_meeting_is_offered_a_minute_before_it_starts() {
        let mut planner = planned([sync()]);
        let early = planner.turn(TEN - 2 * MINUTE, &IDLE);
        assert_eq!((early.offer.len(), early.next), (0, Some(TEN - MINUTE)));
        assert_eq!(titles(&planner.turn(TEN - MINUTE, &IDLE).offer), ["Weekly sync"]);
    }

    /// The banner's task waits until `next`, so a time gone by would have it spin.
    #[test]
    fn it_never_asks_to_look_again_at_once() {
        let calls = [Call::begun(TEN), Call { on_mic: false, ..Call::begun(TEN) }];
        let by_hand = Slot::ByHand(TEN - 5 * MINUTE);
        for slot in [Slot::Free, Slot::Paused, Slot::InPerson, by_hand, Slot::Taken] {
            for calls in [&calls[..0], &calls[..1], &calls[1..]] {
                let mut planner = planned([sync(), review()]);
                for now in (TEN - 20 * MINUTE..TEN + HOUR).step_by(30_000) {
                    let turn = planner.turn(now, &Around { slot, calls, ..IDLE });
                    assert!(turn.next.is_none_or(|at| at > now), "{slot:?} {calls:?} at {now}");
                    // Half of them wait, as with the screen locked.
                    for meeting in turn.offer.iter().filter(|_| now % MINUTE == 0) {
                        planner.post(meeting);
                    }
                }
            }
        }
    }

    /// The Mac was locked or asleep at the time, or Humla wasn't running.
    #[test]
    fn a_meeting_on_now_is_offered_late_but_not_once_it_is_over() {
        assert_eq!(planned([sync()]).turn(TEN + 20 * MINUTE, &IDLE).offer.len(), 1);
        assert_eq!(planned([sync()]).turn(TEN + 30 * MINUTE, &IDLE), Turn::default());
    }

    #[test]
    fn a_meeting_is_offered_until_a_banner_is_posted_and_never_again() {
        let mut planner = planned([sync()]);
        assert_eq!(planner.turn(TEN, &IDLE).offer.len(), 1);
        assert_eq!(post(&mut planner, TEN, &IDLE).len(), 1);
        assert!(planner.turn(TEN + MINUTE, &IDLE).offer.is_empty());
        planner.read(vec![sync()], &["work"], TEN + 2 * MINUTE);
        assert!(planner.turn(TEN + 2 * MINUTE, &IDLE).offer.is_empty());
    }

    #[test]
    fn a_banner_goes_when_its_meeting_ends() {
        let mut planner = planned([sync()]);
        let banner = post(&mut planner, TEN - MINUTE, &IDLE);
        let shown = planner.turn(TEN, &IDLE);
        assert_eq!((shown.withdraw.len(), shown.next), (0, Some(TEN + 30 * MINUTE)));
        assert_eq!(planner.turn(TEN + 30 * MINUTE, &IDLE).withdraw, banner);
        assert_eq!(planner.turn(TEN + 31 * MINUTE, &IDLE), Turn::default());
    }

    #[test]
    fn meetings_at_the_same_time_get_a_banner_each() {
        let mut planner = planned([sync(), at("other", "Interview", TEN)]);
        let banners = post(&mut planner, TEN - MINUTE, &IDLE);
        assert_eq!(banners.len(), 2);
        assert_ne!(banners[0], banners[1]);
    }

    /// The id is logged when the banner is clicked.
    #[test]
    fn a_banners_id_says_nothing_about_the_event() {
        let mut planner = planned([at("kari@example.com", "Salary review", TEN)]);
        let banner = post(&mut planner, TEN, &IDLE).remove(0);
        assert!(is_banner(&banner));
        assert!(!banner.contains("kari") && !banner.contains("Salary"));
    }

    #[test]
    fn a_meeting_that_moves_is_offered_again_at_its_new_time() {
        let mut planner = planned([sync()]);
        let banner = post(&mut planner, TEN - MINUTE, &IDLE);
        planner.read(vec![Meeting { ends_at: TEN + 2 * HOUR, starts_at: TEN + HOUR, ..sync() }], &["work"], TEN);
        let moved = planner.turn(TEN, &IDLE);
        assert_eq!((moved.withdraw, moved.offer.len(), moved.next), (banner, 0, Some(TEN + HOUR - MINUTE)));
        assert_eq!(planner.turn(TEN + HOUR - MINUTE, &IDLE).offer.len(), 1);
    }

    #[test]
    fn a_meeting_gone_from_its_calendar_is_not_offered() {
        let mut planner = planned([sync(), review()]);
        let banner = post(&mut planner, TEN, &IDLE);
        planner.read(Vec::new(), &["work"], TEN);
        assert_eq!(planner.turn(TEN + 30 * MINUTE, &IDLE), Turn { withdraw: banner, ..Turn::default() });
    }

    #[test]
    fn losing_access_takes_the_banners_back_and_getting_it_back_offers_nothing_twice() {
        let mut planner = planned([sync(), review()]);
        let banner = post(&mut planner, TEN, &IDLE);
        planner.forget_meetings();
        assert_eq!(planner.turn(TEN + MINUTE, &IDLE), Turn { withdraw: banner, ..Turn::default() });
        planner.read(vec![sync(), review()], &["work"], TEN + 2 * MINUTE);
        assert!(planner.turn(TEN + 2 * MINUTE, &IDLE).offer.is_empty());
    }

    /// The user opened the note from Up next and pressed record there.
    #[test]
    fn a_recording_into_a_meetings_note_is_of_that_meeting_while_it_is_on() {
        let planner = planned([sync()]);
        let recorded = |now| planner.meeting_recorded(&sync().keys, now).is_some();
        assert!(!recorded(TEN - 11 * MINUTE));
        assert!(recorded(TEN - 10 * MINUTE) && recorded(TEN + 29 * MINUTE));
        assert!(!recorded(TEN + 30 * MINUTE));
        assert!(planner.meeting_recorded(&review().keys, TEN).is_none());
    }

    /// Accounts drop out of the store for a while and come back.
    #[test]
    fn a_meeting_whose_calendar_is_missing_is_still_offered() {
        let mut planner = planned([sync(), review()]);
        post(&mut planner, TEN, &IDLE);
        planner.read(Vec::new(), &[], TEN);
        assert!(planner.turn(TEN + MINUTE, &IDLE).withdraw.is_empty());
        assert_eq!(titles(&planner.turn(TEN + 29 * MINUTE, &IDLE).offer), ["Design review"]);
        // Back again with another start, it isn't there twice.
        planner.read(vec![Meeting { starts_at: TEN + 40 * MINUTE, ..review() }], &["work"], TEN);
        assert!(planner.turn(TEN + 29 * MINUTE, &IDLE).offer.is_empty());
    }

    #[test]
    fn a_silenced_series_gets_no_banner_and_the_others_do() {
        let silenced = silence(&[], &weekly(1));
        let around = Around { silenced: &silenced, ..IDLE };
        let mut planner = planned([weekly(1), weekly(2), standup(1)]);
        let banner = planner.post(&weekly(1));
        assert_eq!(planner.turn(weekly(1).starts_at, &around), Turn { withdraw: vec![banner], ..Turn::default() });
        assert!(planner.turn(weekly(2).starts_at, &around).offer.is_empty());
        assert_eq!(planner.turn(standup(1).starts_at, &around).offer, [standup(1)]);
    }

    #[test]
    fn no_banner_comes_or_stays_with_the_banner_switched_off() {
        let off = Around { on: false, ..IDLE };
        let mut planner = planned([sync(), review()]);
        let banner = post(&mut planner, TEN, &IDLE);
        assert_eq!(planner.turn(TEN, &off), Turn { withdraw: banner, ..Turn::default() });
        assert_eq!(planner.turn(TEN + 30 * MINUTE, &off), Turn::default());
        assert_eq!(titles(&planner.turn(TEN + 30 * MINUTE, &IDLE).offer), ["Design review"]);
    }

    #[test]
    fn while_a_call_is_recorded_the_next_banner_waits_until_the_slot_is_free() {
        let mut planner = planned([review()]);
        assert_eq!(planner.turn(TEN + 35 * MINUTE, &during(Slot::Taken)), Turn::default());
        assert_eq!(planner.turn(TEN + 40 * MINUTE, &IDLE).offer.len(), 1);
        // The recording ran until it was over.
        assert_eq!(planner.turn(TEN + 60 * MINUTE, &IDLE), Turn::default());
    }

    #[test]
    fn during_an_in_person_recording_the_next_meeting_is_offered_as_it_starts() {
        let mut planner = planned([review()]);
        let around = during(Slot::InPerson);
        let waiting = planner.turn(TEN + 29 * MINUTE, &around);
        assert_eq!((waiting.offer.len(), waiting.next), (0, Some(TEN + 30 * MINUTE)));
        assert_eq!(planner.turn(TEN + 30 * MINUTE, &around).offer.len(), 1);
    }

    /// The user pressed record in a note of their own as it was about to begin.
    #[test]
    fn a_recording_started_by_hand_just_before_a_meeting_is_taken_for_its() {
        let mut planner = planned([sync()]);
        let by_hand = during(Slot::ByHand(TEN - 10 * MINUTE));
        let waiting = Turn { next: Some(TEN + 5 * MINUTE), ..Turn::default() };
        assert_eq!(planner.turn(TEN - MINUTE, &by_hand), waiting);
        assert_eq!(planner.turn(TEN, &by_hand), waiting);
        assert_eq!(planner.turn(TEN + 5 * MINUTE, &by_hand), Turn::default());
        assert_eq!(planner.turn(TEN + 10 * MINUTE, &IDLE), Turn::default());
    }

    /// It was a test of the microphone, or a memo.
    #[test]
    fn a_meeting_is_offered_when_a_recording_by_hand_stops_as_it_begins() {
        let mut planner = planned([sync()]);
        planner.turn(TEN, &during(Slot::ByHand(TEN - 2 * MINUTE)));
        assert_eq!(planner.turn(TEN + 4 * MINUTE, &IDLE).offer.len(), 1);
    }

    #[test]
    fn a_recording_by_hand_in_the_middle_of_a_meeting_can_be_a_test_too() {
        let mut planner = planned([sync()]);
        let by_hand = during(Slot::ByHand(TEN + 3 * MINUTE));
        let waiting = Turn { next: Some(TEN + 8 * MINUTE), ..Turn::default() };
        assert_eq!(planner.turn(TEN + 6 * MINUTE, &by_hand), waiting);
        assert_eq!(planner.turn(TEN + 7 * MINUTE, &IDLE).offer.len(), 1);
    }

    #[test]
    fn a_recording_by_hand_from_long_before_makes_way_as_the_meeting_starts() {
        let mut planner = planned([sync()]);
        let by_hand = during(Slot::ByHand(TEN - 10 * MINUTE - 1));
        assert_eq!(planner.turn(TEN - MINUTE, &by_hand), Turn { next: Some(TEN), ..Turn::default() });
        assert_eq!(planner.turn(TEN, &by_hand).offer.len(), 1);
    }

    #[test]
    fn a_meeting_moved_while_it_is_recorded_is_not_offered_at_its_new_time() {
        let later = |minutes| {
            let starts_at = TEN + minutes * MINUTE;
            Meeting { starts_at, ends_at: starts_at + 30 * MINUTE, ..sync() }
        };
        let own = sync();
        let recorded = Around { recording: Some(&own), ..during(Slot::InPerson) };
        let mut planner = planned([sync()]);
        planner.recorded(&sync());
        planner.read(vec![later(15)], &["work"], TEN + 5 * MINUTE);
        assert_eq!(planner.turn(TEN + 5 * MINUTE, &recorded), Turn::default());
        assert_eq!(planner.turn(TEN + 20 * MINUTE, &IDLE), Turn::default());

        // Put off until the afternoon, so it was stopped again.
        planner.read(vec![later(240)], &["work"], TEN + 21 * MINUTE);
        let put_off = planner.turn(TEN + 21 * MINUTE, &recorded);
        assert_eq!((put_off.offer.len(), put_off.next), (0, Some(TEN + 230 * MINUTE)));
        assert_eq!(planner.turn(TEN + 239 * MINUTE, &IDLE).offer.len(), 1);
    }

    #[test]
    fn a_recording_paused_since_its_call_ended_holds_nothing_back() {
        assert_eq!(planned([review()]).turn(TEN + 29 * MINUTE, &during(Slot::Paused)).offer.len(), 1);
    }

    /// Nobody had answered it, and the memo wasn't the meeting.
    #[test]
    fn a_banner_that_a_memo_took_back_comes_again() {
        let mut planner = planned([sync()]);
        let banner = post(&mut planner, TEN - MINUTE, &IDLE);
        assert_eq!(planner.withdraw_all(&[]), banner);
        assert_eq!(planner.turn(TEN - 41 * SECOND, &during(Slot::Taken)), Turn::default());
        let memo = during(Slot::ByHand(TEN - 40 * SECOND));
        assert!(planner.turn(TEN - 30 * SECOND, &memo).offer.is_empty());
        assert_eq!(post(&mut planner, TEN - 20 * SECOND, &IDLE), banner);
    }

    #[test]
    fn a_banner_that_a_recording_by_hand_of_its_meeting_took_back_doesnt_come_again() {
        let mut planner = planned([sync()]);
        post(&mut planner, TEN - MINUTE, &IDLE);
        planner.withdraw_all(&[]);
        let by_hand = during(Slot::ByHand(TEN - 40 * SECOND));
        assert_eq!(planner.turn(TEN + 5 * MINUTE, &by_hand), Turn::default());
        assert_eq!(planner.turn(TEN + 10 * MINUTE, &IDLE), Turn::default());
    }

    /// The prompt was the meeting's, since it was up as the meeting began.
    #[test]
    fn a_meeting_whose_prompt_a_memo_took_back_gets_a_banner() {
        let mut planner = planned([sync()]);
        let calls = [Call::begun(TEN - 2 * MINUTE)];
        planner.turn(TEN, &Around { calls: &calls, ..IDLE });
        assert!(planner.withdraw_all(&calls).is_empty());
        assert_eq!(planner.turn(TEN + 2 * MINUTE, &IDLE).offer.len(), 1);
    }

    #[test]
    fn a_banner_the_user_closed_never_comes_again() {
        let mut planner = planned([sync()]);
        let banner = post(&mut planner, TEN - MINUTE, &IDLE).remove(0);
        planner.closed(&banner);
        assert!(planner.withdraw_all(&[]).is_empty());
        assert_eq!(planner.turn(TEN + MINUTE, &IDLE), Turn::default());
    }

    #[test]
    fn a_meeting_that_is_recorded_takes_back_every_banner_for_good() {
        let mut planner = planned([sync(), at("other", "Interview", TEN)]);
        let mut banners = post(&mut planner, TEN - MINUTE, &IDLE);
        let mut taken_back = planner.withdraw_all(&[]);
        banners.sort();
        taken_back.sort();
        assert_eq!(taken_back, banners);

        let own = sync();
        planner.chosen(Some(&own));
        let recorded = Around { recording: Some(&own), ..during(Slot::InPerson) };
        assert_eq!(planner.turn(TEN, &recorded), Turn::default());
        assert_eq!(planner.turn(TEN + 5 * MINUTE, &IDLE), Turn::default());
    }

    /// It can be the meeting's own, joined too late to be known as that.
    #[test]
    fn a_call_of_no_meeting_that_is_recorded_takes_back_every_banner_for_good() {
        let mut planner = planned([sync()]);
        post(&mut planner, TEN - MINUTE, &IDLE);
        planner.withdraw_all(&[]);
        planner.chosen(None);
        assert_eq!(planner.turn(TEN + 20 * MINUTE, &during(Slot::Taken)), Turn::default());
        assert_eq!(planner.turn(TEN + 25 * MINUTE, &IDLE), Turn::default());
    }

    /// Joined early, with ten minutes left of the one being recorded.
    #[test]
    fn a_prompt_before_the_start_doesnt_use_up_the_banner_when_another_is_recorded() {
        let mut planner = planned([sync(), review()]);
        let calls = [Call::begun(TEN + 20 * MINUTE)];
        planner.turn(TEN + 20 * MINUTE, &Around { calls: &calls, ..IDLE });
        planner.withdraw_all(&calls);
        planner.chosen(Some(&sync()));
        assert_eq!(titles(&planner.turn(TEN + 30 * MINUTE, &during(Slot::InPerson)).offer), ["Design review"]);
    }

    #[test]
    fn a_meeting_being_recorded_is_not_offered_afterwards() {
        let mut planner = planned([sync()]);
        // From its own note, before the banner was due.
        planner.recorded(&sync());
        assert_eq!(planner.turn(TEN + 10 * MINUTE, &IDLE), Turn::default());
    }

    #[test]
    fn a_call_belongs_to_the_meeting_it_is_joined_around_the_start_of() {
        let planner = planned([sync()]);
        let joined = |since| planner.meeting_of_call(&Call::begun(since)).map(|m| m.title.as_str());
        assert_eq!(joined(TEN - 10 * MINUTE - 1), None);
        assert_eq!(joined(TEN - 10 * MINUTE), Some("Weekly sync"));
        assert_eq!(joined(TEN + 15 * MINUTE), Some("Weekly sync"));
        assert_eq!(joined(TEN + 15 * MINUTE + 1), None);
    }

    /// The prompt can be pressed long after the meeting was due to end.
    #[test]
    fn a_call_that_runs_over_still_belongs_to_its_meeting() {
        let mut planner = planned([sync()]);
        planner.read(vec![review()], &["work"], TEN + 45 * MINUTE);
        assert_eq!(planner.meeting_of_call(&Call::begun(TEN - MINUTE)), Some(&sync()));
        // A meeting moved to another time isn't at its old one as well.
        let moved = Meeting { starts_at: TEN + 2 * HOUR, ends_at: TEN + 3 * HOUR, ..sync() };
        planner.read(vec![moved], &["work"], TEN + 45 * MINUTE);
        assert_eq!(planner.meeting_of_call(&Call::begun(TEN - MINUTE)), None);
    }

    #[test]
    fn of_two_meetings_a_call_fits_the_users_own_wins_and_then_the_nearest() {
        let near = at("near", "Interview", TEN + 10 * MINUTE);
        let own = Meeting { mine: true, ..sync() };
        let joined = |meetings: [Meeting; 2]| {
            let planner = planned(meetings);
            planner.meeting_of_call(&Call::begun(TEN + 8 * MINUTE)).map(|m| m.title.clone())
        };
        assert_eq!(joined([own, near.clone()]).as_deref(), Some("Weekly sync"));
        assert_eq!(joined([sync(), near]).as_deref(), Some("Interview"));
    }

    /// Humla was opened in the middle of it.
    #[test]
    fn a_call_found_going_on_is_the_meetings_that_is_on() {
        let own = Meeting { mine: true, ..review() };
        let planner = planned([sync(), own]);
        let found = |since| {
            let meeting = planner.meeting_of_call(&Call { is_older: true, ..Call::begun(since) });
            meeting.map(|m| m.title.as_str())
        };
        assert_eq!(found(TEN - 11 * MINUTE), None);
        assert_eq!(found(TEN - 5 * MINUTE), Some("Weekly sync"));
        assert_eq!(found(TEN + 25 * MINUTE), Some("Weekly sync"));
        assert_eq!(found(TEN + 50 * MINUTE), Some("Design review"));
        assert_eq!(found(TEN + 61 * MINUTE), None);
    }

    #[test]
    fn a_call_belongs_to_a_silenced_series_too() {
        let mut planner = planned([weekly(1)]);
        let silenced = silence(&[], &weekly(1));
        planner.turn(weekly(1).starts_at, &Around { silenced: &silenced, ..IDLE });
        assert_eq!(planner.meeting_of_call(&Call::begun(weekly(1).starts_at)), Some(&weekly(1)));
    }

    #[test]
    fn a_prompt_for_the_call_replaces_the_banner() {
        let mut planner = planned([sync()]);
        let banner = post(&mut planner, TEN - MINUTE, &IDLE);
        let joined = Around { calls: &[Call::begun(TEN - 30 * SECOND)], ..IDLE };
        assert_eq!(planner.turn(TEN - 30 * SECOND, &joined).withdraw, banner);
        assert_eq!(planner.turn(TEN, &joined), Turn::default());
        assert_eq!(planner.turn(TEN + 5 * MINUTE, &IDLE), Turn::default());
    }

    #[test]
    fn a_prompt_for_a_call_leaves_the_banner_of_another_meeting_at_that_time() {
        let own = Meeting { mine: true, ..sync() };
        let mut planner = planned([own, at("other", "Interview", TEN)]);
        let banners = post(&mut planner, TEN - MINUTE, &IDLE);
        let testing = Around { calls: &[Call::begun(TEN - 30 * SECOND)], ..IDLE };
        assert_eq!(planner.turn(TEN - 30 * SECOND, &testing).withdraw, banners[..1]);
        assert_eq!(titles(&planner.turn(TEN + MINUTE, &IDLE).offer), ["Weekly sync"]);
    }

    #[test]
    fn a_meeting_is_not_offered_while_its_call_has_a_prompt() {
        let mut planner = planned([sync()]);
        let calls = [Call::begun(TEN - 5 * MINUTE)];
        let joined = Around { calls: &calls, ..IDLE };
        let waiting = planner.turn(TEN - MINUTE, &joined);
        assert_eq!((waiting.offer.len(), waiting.next), (0, Some(TEN)));
        // Still in the call as it starts, so that prompt was the meeting's.
        assert_eq!(planner.turn(TEN, &joined), Turn::default());
        assert_eq!(planner.turn(TEN + 10 * MINUTE, &IDLE), Turn::default());
    }

    #[test]
    fn a_microphone_test_before_the_start_does_not_use_up_the_banner() {
        let mut planner = planned([sync()]);
        // The prompt outlives the app letting go by a minute.
        let calls = [Call { on_mic: false, ..Call::begun(TEN - 3 * MINUTE) }];
        assert!(planner.turn(TEN, &Around { calls: &calls, ..IDLE }).offer.is_empty());
        assert_eq!(planner.turn(TEN + MINUTE / 2, &IDLE).offer.len(), 1);
    }

    /// The prompt for the test replaced it.
    #[test]
    fn a_microphone_test_in_the_last_minute_does_not_use_up_the_banner() {
        let testing = Call::begun(TEN - 40 * SECOND);
        let tested = Call { on_mic: false, ..testing };
        let mut planner = planned([sync()]);
        let banner = post(&mut planner, TEN - MINUTE, &IDLE);
        let replaced = planner.turn(testing.since, &Around { calls: &[testing], ..IDLE });
        assert_eq!(replaced, Turn { withdraw: banner, next: Some(TEN), ..Turn::default() });
        assert_eq!(planner.turn(TEN, &Around { calls: &[tested], ..IDLE }), Turn::default());
        assert_eq!(planner.turn(TEN + 30 * SECOND, &IDLE).offer.len(), 1);
    }

    #[test]
    fn a_sound_is_kept_out_of_every_recording() {
        assert!(!Slot::Free.is_recording());
        assert!(!Slot::Paused.is_recording());
        assert!(Slot::InPerson.is_recording());
        assert!(Slot::ByHand(TEN).is_recording());
        assert!(Slot::Taken.is_recording());
    }

    /// Two meetings at the same time, say, and the user records the other.
    #[test]
    fn a_banner_that_made_way_for_a_prompt_is_gone_for_good_once_a_meeting_is_recorded() {
        let mut planner = planned([sync()]);
        post(&mut planner, TEN - MINUTE, &IDLE);
        planner.turn(TEN - 30 * SECOND, &Around { calls: &[Call::begun(TEN - 30 * SECOND)], ..IDLE });
        assert!(planner.withdraw_all(&[]).is_empty());
        planner.chosen(Some(&at("other", "Interview", TEN)));
        assert_eq!(planner.turn(TEN + 5 * MINUTE, &IDLE), Turn::default());
    }

    #[test]
    fn a_banner_is_accepted_once_with_the_meeting_as_it_is_now() {
        let mut planner = planned([sync()]);
        let banner = post(&mut planner, TEN, &IDLE).remove(0);
        planner.read(vec![Meeting { title: "Weekly sync (short)".into(), ..sync() }], &["work"], TEN);
        assert_eq!(planner.accept(&banner, TEN).map(|m| m.title).as_deref(), Some("Weekly sync (short)"));
        assert_eq!(planner.accept(&banner, TEN), None);
    }

    /// The press opened Humla, and the window is on its way.
    #[test]
    fn a_banner_pressed_is_not_posted_again_before_it_is_answered() {
        let banner = post(&mut planned([sync()]), TEN, &IDLE).remove(0);
        let mut planner = Planner::default();
        planner.press(&banner);
        assert!(!planner.knows(&banner));
        planner.read(vec![sync()], &["work"], TEN);
        assert!(planner.knows(&banner));
        assert_eq!(planner.turn(TEN, &IDLE), Turn::default());
        // Nor does the prompt for its call use it up.
        assert_eq!(planner.turn(TEN, &Around { calls: &[Call::begun(TEN)], ..IDLE }), Turn::default());
        assert_eq!(planner.accept(&banner, TEN), Some(sync()));
        assert_eq!(planner.turn(TEN, &IDLE), Turn::default());
    }

    /// The press is most likely the start of a recording, which takes every
    /// banner back.
    #[test]
    fn nothing_is_offered_while_a_press_waits_to_be_answered() {
        let mut planner = planned([sync(), at("other", "Interview", TEN)]);
        let pressed = banner_id(&sync());
        planner.press(&pressed);
        assert_eq!(planner.turn(TEN, &IDLE), Turn::default());

        planner.accept(&pressed, TEN);
        assert_eq!(titles(&planner.turn(TEN, &IDLE).offer), ["Interview"]);
    }

    #[test]
    fn a_banner_whose_press_came_to_nothing_can_be_posted_again() {
        let banner = post(&mut planned([sync()]), TEN, &IDLE).remove(0);
        let mut planner = Planner::default();
        planner.press(&banner);
        assert_eq!(planner.accept(&banner, TEN), None);
        planner.read(vec![sync()], &["work"], TEN);
        assert_eq!(planner.turn(TEN, &IDLE).offer.len(), 1);
    }

    #[test]
    fn a_recording_is_of_the_meeting_it_began_around_the_start_of() {
        assert!(!sync().takes_recording(TEN - 10 * MINUTE - 1));
        assert!(sync().takes_recording(TEN - 10 * MINUTE) && sync().takes_recording(TEN + 20 * MINUTE));
    }

    /// Humla quit with the banner in Notification Center.
    #[test]
    fn a_banner_from_before_a_restart_is_accepted_while_its_meeting_is_on() {
        let banner = post(&mut planned([sync()]), TEN, &IDLE).remove(0);
        assert_eq!(planned([sync()]).accept(&banner, TEN + 5 * MINUTE), Some(sync()));
        assert_eq!(planned([sync()]).accept(&banner, TEN + 30 * MINUTE), None);
    }
}

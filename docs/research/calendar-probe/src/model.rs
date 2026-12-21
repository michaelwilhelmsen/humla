//! What a scan reads off EventKit, and the unlabelled rules (#289 §2).

use std::collections::HashMap;

use chrono::TimeZone;

use crate::calendar_ids::IdCheck;
use crate::links::Hit;

/// The user's own answer to an event.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Answer {
    Accepted,
    Tentative,
    Pending,
    Declined,
    Delegated,
    Completed,
    InProcess,
    Unknown,
    /// The user organised it and has no attendee entry of their own.
    Organizer,
    /// Other people are on it, the user isn't (a shared or delegate calendar).
    NotInvited,
    /// Nobody is on it: a hold, a block, a reminder to self.
    NoAttendees,
}

impl Answer {
    pub const ALL: [Answer; 11] = [
        Answer::Accepted,
        Answer::Tentative,
        Answer::Pending,
        Answer::Declined,
        Answer::Delegated,
        Answer::Completed,
        Answer::InProcess,
        Answer::Unknown,
        Answer::Organizer,
        Answer::NotInvited,
        Answer::NoAttendees,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Answer::Accepted => "accepted",
            Answer::Tentative => "tentative",
            Answer::Pending => "pending",
            Answer::Declined => "declined",
            Answer::Delegated => "delegated",
            Answer::Completed => "completed",
            Answer::InProcess => "in process",
            Answer::Unknown => "unknown",
            Answer::Organizer => "organizer",
            Answer::NotInvited => "not invited",
            Answer::NoAttendees => "no attendees",
        }
    }
}

/// A participant as EventKit gives one, cut down to what the rules use.
#[derive(Clone, Debug, PartialEq)]
pub struct Person {
    /// The participant's URL, lowercased: `mailto:kari@example.com`.
    pub url: Option<String>,
    pub name: Option<String>,
    /// `isCurrentUser`.
    pub me: bool,
    pub kind: PersonKind,
    /// Their answer; only the user's own is used.
    pub answer: Answer,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PersonKind {
    Person,
    Room,
    Resource,
    Group,
    Unknown,
}

/// Whether the organizer also has an attendee entry.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum OrganizerSeen {
    #[default]
    NoOrganizer,
    Listed,
    /// Left out of the attendees: some providers do this.
    Missing,
}

/// Who is on an event, as the rules count them.
#[derive(Clone, Debug, PartialEq)]
pub struct People {
    pub others: u32,
    pub rooms: u32,
    pub resources: u32,
    pub groups: u32,
    pub attendees: u32,
    pub me_attendee: bool,
    pub me_organizer: bool,
    pub organizer: OrganizerSeen,
    pub answer: Answer,
}

/// The same participant: by URL, else by name.
fn same_person(a: &Person, b: &Person) -> bool {
    let name = |p: &Person| {
        p.name
            .as_deref()
            .map(|n| n.trim().to_lowercase())
            .filter(|n| !n.is_empty())
    };
    matches!((&a.url, &b.url), (Some(x), Some(y)) if x == y)
        || matches!((name(a), name(b)), (Some(x), Some(y)) if x == y)
}

/// Counts the people on an event. Attendees of type person or unknown are
/// other people, rooms, resources and groups are counted apart, and an
/// organizer who isn't the user counts as one more person unless they also
/// have an attendee entry: a provider may leave them out, and a 1:1 someone
/// else set up would otherwise have nobody else on it.
pub fn people(attendees: &[Person], organizer: Option<&Person>) -> People {
    let mut counted = People {
        others: 0,
        rooms: 0,
        resources: 0,
        groups: 0,
        attendees: u32::try_from(attendees.len()).unwrap_or(u32::MAX),
        me_attendee: false,
        me_organizer: false,
        organizer: OrganizerSeen::NoOrganizer,
        answer: Answer::NotInvited,
    };
    let mut mine = None;
    for person in attendees {
        if person.me {
            mine = Some(person.answer);
            continue;
        }
        match person.kind {
            PersonKind::Room => counted.rooms += 1,
            PersonKind::Resource => counted.resources += 1,
            PersonKind::Group => counted.groups += 1,
            PersonKind::Person | PersonKind::Unknown => counted.others += 1,
        }
    }
    if let Some(organizer) = organizer {
        let listed = attendees.iter().any(|a| same_person(a, organizer));
        counted.organizer = if listed {
            OrganizerSeen::Listed
        } else {
            OrganizerSeen::Missing
        };
        counted.me_organizer = organizer.me;
        if !organizer.me && !listed {
            counted.others += 1;
        }
    }
    counted.me_attendee = mine.is_some();
    counted.answer = match mine {
        Some(answer) => answer,
        None if counted.me_organizer => Answer::Organizer,
        None if attendees.is_empty() && organizer.is_none() => Answer::NoAttendees,
        None => Answer::NotInvited,
    };
    counted
}

/// An account (`EKSource`), named only by type and number in anything
/// meant to be pasted.
#[derive(Clone, Debug, PartialEq)]
pub struct Account {
    /// `exchange`, `caldav`, `local`, `subscribed`, `birthdays`, `mobileme`.
    pub kind: &'static str,
    /// A coarse guess from the account's title: `google`, `icloud`,
    /// `microsoft`, `exchange`, … Never the title itself.
    pub provider: &'static str,
    /// `exchange 1`, `caldav 2`.
    pub label: String,
    pub delegate: bool,
    pub calendars: u32,
    /// Events from four weeks back to four weeks ahead.
    pub events_around: u32,
    /// Newest `lastModifiedDate` / `creationDate` among those, Unix seconds.
    pub newest_change: Option<i64>,
    pub newest_created: Option<i64>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Calendar {
    /// `calendarIdentifier`: local only (`calendars.json`), never in the summary.
    pub identifier: String,
    /// The calendar's own title: local only, never in the summary.
    pub title: String,
    pub account: Option<usize>,
    /// `local`, `caldav`, `exchange`, `subscription`, `birthday`.
    pub kind: &'static str,
    pub read_only: bool,
    pub subscribed: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Event {
    /// Unix seconds.
    pub start: i64,
    pub minutes: i64,
    pub all_day: bool,
    pub availability: &'static str,
    pub status: &'static str,
    pub cancelled: bool,
    pub calendar: Option<usize>,
    /// Local only, never in the summary.
    pub title: String,
    pub answer: Answer,
    /// People other than the user: attendees of type person or unknown, plus
    /// an organizer who isn't the user and isn't among them.
    pub others: u32,
    pub rooms: u32,
    pub resources: u32,
    pub groups: u32,
    /// Any location text.
    pub location: bool,
    pub geocoded: bool,
    pub hits: Vec<Hit>,
    pub recurring: bool,
    /// A moved or edited occurrence.
    pub detached: bool,
    /// Events sharing this one's external identifier and occurrence date.
    pub copies: u32,
    /// Another calendar's copy of an occurrence that is counted elsewhere:
    /// the PRD prompts once per occurrence.
    pub repeat: bool,
    /// On an account the user only manages for someone else, where
    /// `isCurrentUser` means that account's owner.
    pub delegate: bool,
    /// On a calendar the user can edit, so one of theirs rather than one
    /// they were only given sight of.
    pub editable: bool,
    /// Attendee entries of any type, the user's own included.
    pub attendees: u32,
    /// An attendee entry has `isCurrentUser`.
    pub me_attendee: bool,
    /// The organizer has `isCurrentUser`.
    pub me_organizer: bool,
    pub organizer: OrganizerSeen,
    /// `calendarItemExternalIdentifier`: local only, never in the summary.
    pub external_id: Option<String>,
    /// `occurrenceDate`, Unix seconds.
    pub occurrence: Option<i64>,
}

impl Event {
    /// Someone else is on it. A group address stands for people; rooms and
    /// resources don't.
    pub fn has_company(&self) -> bool {
        self.others >= 1 || self.groups >= 1
    }

    /// **G**, Granola's rule: someone else is on it, the user hasn't declined,
    /// and it is a real slot, counted once however many calendars hold it.
    pub fn g(&self) -> bool {
        !self.repeat
            && self.has_company()
            && self.answer != Answer::Declined
            && !self.all_day
            && !self.cancelled
    }

    /// **L**, loose in-person: G with no call recognised.
    pub fn l(&self) -> bool {
        self.g() && self.hits.is_empty()
    }

    /// **S**, strict in-person: L with a room booked or a location.
    pub fn s(&self) -> bool {
        self.l() && (self.rooms >= 1 || self.location)
    }

    /// The event names the user (`isCurrentUser`), as its organizer or as an
    /// attendee. EventKit can't always tell: a second Google account, an
    /// alias or a group invitation may leave them unnamed.
    pub fn names_me(&self) -> bool {
        self.me_attendee || self.me_organizer
    }

    /// **P**, the PRD's rule (#298): G on the user's own calendars. On one they
    /// can't edit, only when the event names them; on one they manage for
    /// someone else, never.
    pub fn p(&self) -> bool {
        self.g() && !self.delegate && (self.editable || self.names_me())
    }
}

/// Counts the copies of each occurrence (external identifier and occurrence
/// date, #287 §5) and marks all but one as repeats. The one kept is the copy
/// that would prompt: the user's own invitation before a shared calendar's.
pub fn mark_copies(events: &mut [Event]) {
    let mut groups: HashMap<(String, i64), Vec<usize>> = HashMap::new();
    for (i, event) in events.iter_mut().enumerate() {
        (event.copies, event.repeat) = (1, false);
        if let Some(id) = &event.external_id {
            let when = event.occurrence.unwrap_or(event.start);
            groups.entry((id.clone(), when)).or_default().push(i);
        }
    }
    for members in groups.values().filter(|m| m.len() > 1) {
        let kept = members
            .iter()
            .copied()
            .max_by_key(|&i| (events[i].p(), events[i].g(), std::cmp::Reverse(i)));
        for &i in members {
            events[i].copies = u32::try_from(members.len()).unwrap_or(u32::MAX);
            events[i].repeat = Some(i) != kept;
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Scan {
    pub days: u32,
    /// Unix seconds.
    pub now: i64,
    pub os: String,
    pub access: String,
    /// The window's query, and the eight weeks around now.
    pub query_secs: f64,
    pub around_secs: f64,
    pub refreshed: bool,
    pub accounts: Vec<Account>,
    pub calendars: Vec<Calendar>,
    pub events: Vec<Event>,
    /// Whether the calendar identifiers held since the last scan.
    pub ids: IdCheck,
}

impl Scan {
    pub fn weeks(&self) -> f64 {
        f64::from(self.days) / 7.0
    }

    pub fn calendar_label(&self, index: Option<usize>) -> String {
        index.map_or_else(
            || "no calendar".to_string(),
            |i| format!("calendar {}", i + 1),
        )
    }

    pub fn account_of(&self, calendar: Option<usize>) -> Option<&Account> {
        calendar
            .and_then(|c| self.calendars.get(c))
            .and_then(|c| c.account)
            .and_then(|a| self.accounts.get(a))
    }

    pub fn account_label(&self, calendar: Option<usize>) -> String {
        self.account_of(calendar)
            .map_or_else(|| "no account".to_string(), |a| a.label.clone())
    }

    /// `caldav · google`, `exchange · microsoft · delegate`: what the
    /// summary's per-account-type counts are keyed by.
    pub fn account_type(&self, calendar: Option<usize>) -> String {
        match self.account_of(calendar) {
            Some(a) if a.delegate => format!("{} · {} · delegate", a.kind, a.provider),
            Some(a) => format!("{} · {}", a.kind, a.provider),
            None => "no account".to_string(),
        }
    }
}

/// An account Calendar.app doesn't call Google, a Workspace address say,
/// is Google if most of its events carry Google's `@google.com` UIDs.
pub fn provider_from_uids(
    provider: &'static str,
    kind: &str,
    google_uids: u32,
    events: u32,
) -> &'static str {
    if provider == "unknown" && kind == "caldav" && events > 0 && 2 * google_uids > events {
        "google"
    } else {
        provider
    }
}

/// `2026-12-01 09:30`, local time.
pub fn local_time(secs: i64) -> String {
    chrono::Local
        .timestamp_opt(secs, 0)
        .single()
        .map(|t| t.format("%Y-%m-%d %H:%M").to_string())
        .unwrap_or_default()
}

/// `2026-12-01`, local time.
pub fn local_day(secs: i64) -> String {
    chrono::Local
        .timestamp_opt(secs, 0)
        .single()
        .map(|t| t.format("%Y-%m-%d").to_string())
        .unwrap_or_default()
}

#[cfg(test)]
pub mod fixture {
    use super::*;
    use crate::links;

    pub const NOW: i64 = 1_766_300_000; // 2025-12-21, any fixed instant will do

    pub fn event(start_offset_days: i64) -> Event {
        let start = NOW - start_offset_days * 86_400;
        Event {
            start,
            minutes: 30,
            all_day: false,
            availability: "busy",
            status: "confirmed",
            cancelled: false,
            calendar: Some(0),
            title: "Secret project sync".to_string(),
            answer: Answer::Accepted,
            others: 1,
            rooms: 0,
            resources: 0,
            groups: 0,
            location: false,
            geocoded: false,
            hits: Vec::new(),
            recurring: false,
            detached: false,
            copies: 1,
            repeat: false,
            delegate: false,
            editable: true,
            // The user and one other person; the organizer is among them.
            attendees: 2,
            me_attendee: true,
            me_organizer: false,
            organizer: OrganizerSeen::Listed,
            external_id: Some(format!("uid-{start_offset_days}@google.com")),
            occurrence: Some(start),
        }
    }

    pub fn scan() -> Scan {
        // A weekly series: this week's and an earlier, declined, occurrence.
        let mut plain = event(1);
        plain.recurring = true;
        plain.external_id = Some("series-1@google.com".to_string());
        // Someone else set it up, and the provider left them out of the
        // attendees: the user's own entry is the only one.
        let mut call = event(3);
        call.hits = links::detect(None, None, Some("https://meet.google.com/abc-defg-hij"));
        call.title = "Call with Kari Nordmann".to_string();
        call.attendees = 1;
        call.organizer = OrganizerSeen::Missing;
        // Organised by the user, who has no attendee entry of their own.
        let mut room = event(5);
        room.rooms = 1;
        room.location = true;
        room.title = "Board meeting".to_string();
        room.answer = Answer::Organizer;
        room.me_attendee = false;
        room.me_organizer = true;
        room.organizer = OrganizerSeen::Missing;
        // A moved occurrence of the series, on a colleague's calendar the
        // user can only read, without the user on it.
        let mut place = event(6);
        place.calendar = Some(3);
        place.editable = false;
        place.location = true;
        place.others = 2;
        place.answer = Answer::NotInvited;
        place.me_attendee = false;
        place.detached = true;
        place.external_id = Some("series-1@google.com/RID=787222800".to_string());
        let mut hold = event(7);
        hold.others = 0;
        hold.answer = Answer::NoAttendees;
        hold.attendees = 0;
        hold.me_attendee = false;
        hold.organizer = OrganizerSeen::NoOrganizer;
        hold.occurrence = None;
        let mut declined = event(8);
        declined.answer = Answer::Declined;
        declined.recurring = true;
        declined.external_id = Some("series-1@google.com".to_string());
        let mut all_day = event(9);
        all_day.all_day = true;
        all_day.occurrence = Some(all_day.start - 3_600);
        let mut teams = event(10);
        teams.hits = links::detect(None, Some("Microsoft Teams-møte"), None);
        teams.calendar = Some(1);
        teams.external_id = Some("AAMkTEAMS".to_string());
        // The same meeting on a shared calendar that doesn't name the user.
        let mut teams_copy = teams.clone();
        teams_copy.calendar = Some(2);
        teams_copy.editable = false;
        teams_copy.answer = Answer::NotInvited;
        teams_copy.me_attendee = false;
        let mut events = vec![
            plain, call, room, place, hold, declined, all_day, teams_copy, teams,
        ];
        mark_copies(&mut events);
        Scan {
            days: 28,
            now: NOW,
            os: "Version 15.2 (Build 24C101)".to_string(),
            access: "fullAccess".to_string(),
            query_secs: 0.084,
            around_secs: 0.12,
            refreshed: false,
            ids: IdCheck::NotChecked,
            accounts: vec![
                Account {
                    kind: "caldav",
                    provider: "google",
                    label: "caldav 1".to_string(),
                    delegate: false,
                    calendars: 2,
                    events_around: 40,
                    newest_change: Some(NOW - 3_600),
                    newest_created: Some(NOW - 7_200),
                },
                Account {
                    kind: "exchange",
                    provider: "exchange",
                    label: "exchange 1".to_string(),
                    delegate: false,
                    calendars: 2,
                    events_around: 12,
                    newest_change: Some(NOW - 60 * 86_400),
                    newest_created: Some(NOW - 61 * 86_400),
                },
            ],
            calendars: vec![
                Calendar {
                    identifier: "4B8E-CALDAV-1".to_string(),
                    title: "kari@example.com".to_string(),
                    account: Some(0),
                    kind: "caldav",
                    read_only: false,
                    subscribed: false,
                },
                Calendar {
                    identifier: "AAMk-EXCHANGE-1".to_string(),
                    title: "Calendar".to_string(),
                    account: Some(1),
                    kind: "exchange",
                    read_only: false,
                    subscribed: false,
                },
                Calendar {
                    identifier: "AAMk-EXCHANGE-2".to_string(),
                    title: "Team Fjorden".to_string(),
                    account: Some(1),
                    kind: "exchange",
                    read_only: true,
                    subscribed: false,
                },
                Calendar {
                    identifier: "4B8E-CALDAV-2".to_string(),
                    title: "Ola Nordmann".to_string(),
                    account: Some(0),
                    kind: "caldav",
                    read_only: true,
                    subscribed: false,
                },
            ],
            events,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::fixture::*;
    use super::*;

    #[test]
    fn the_rules_nest() {
        let scan = scan();
        let [plain, call, room, place, hold, declined, all_day, shared, teams] = &scan.events[..]
        else {
            panic!("fixture changed");
        };
        // A meeting with someone, nothing else known: G and L, not S.
        assert!((plain.g(), plain.l(), plain.s()) == (true, true, false));
        // P is G on the user's own calendars, named or not: EventKit may not
        // recognise them.
        assert!(plain.p() && call.p() && teams.p() && room.p());
        let mut unnamed = plain.clone();
        unnamed.me_attendee = false;
        assert!(!unnamed.names_me() && unnamed.p());
        // On a calendar they can only read, it has to name them.
        assert!(place.g() && !place.names_me() && !place.p());
        let mut invited = place.clone();
        invited.me_attendee = true;
        assert!(invited.p());
        // A recognised call is G only.
        assert!((call.g(), call.l(), call.s()) == (true, false, false));
        assert!((teams.g(), teams.l(), teams.s()) == (true, false, false));
        // A room or a place makes it S.
        assert!((room.g(), room.l(), room.s()) == (true, true, true));
        assert!((place.g(), place.l(), place.s()) == (true, true, true));
        // Nobody else, declined, all-day: no rule.
        for event in [hold, declined, all_day] {
            assert!(!event.g() && !event.l() && !event.s() && !event.p());
        }
        // Declining still names the user; it's G that drops it.
        assert!(declined.names_me());
        let mut cancelled = plain.clone();
        cancelled.cancelled = true;
        assert!(!cancelled.g());
        // Tentative and unanswered invitations still prompt under G.
        let mut pending = plain.clone();
        pending.answer = Answer::Pending;
        assert!(pending.g());
        // On two calendars, it prompts once: from the user's own invitation,
        // though the shared calendar's copy comes first.
        assert_eq!((shared.copies, teams.copies), (2, 2));
        assert!(shared.repeat && !shared.g() && !teams.repeat);
        // On an account the user manages, isCurrentUser is its owner.
        let mut managed = plain.clone();
        managed.delegate = true;
        assert!(managed.g() && managed.names_me() && !managed.p());
    }

    #[test]
    fn a_group_address_is_someone_else() {
        // The user invites only team@: nobody is listed, but people are coming.
        let team = Person {
            kind: PersonKind::Group,
            ..person("mailto:team@example.com", "Team")
        };
        let mine = people(&[team], Some(&me()));
        assert_eq!((mine.others, mine.groups), (0, 1));
        let mut event = super::fixture::event(1);
        (event.others, event.groups) = (mine.others, mine.groups);
        (event.me_attendee, event.me_organizer) = (mine.me_attendee, mine.me_organizer);
        assert!(event.g() && event.p());
        // A room or a resource alone isn't company.
        (event.groups, event.rooms, event.resources) = (0, 1, 1);
        assert!(!event.g());
    }

    fn person(url: &str, name: &str) -> Person {
        Person {
            url: (!url.is_empty()).then(|| url.to_string()),
            name: (!name.is_empty()).then(|| name.to_string()),
            me: false,
            kind: PersonKind::Person,
            answer: Answer::Unknown,
        }
    }

    fn me() -> Person {
        Person {
            me: true,
            answer: Answer::Accepted,
            ..person("mailto:me@example.com", "Me")
        }
    }

    #[test]
    fn an_organizer_left_out_of_the_attendees_counts() {
        let kari = person("mailto:kari@example.com", "Kari Nordmann");
        // A 1:1 Kari set up, with only the user's entry among the attendees.
        let one_to_one = people(&[me()], Some(&kari));
        assert_eq!(
            (one_to_one.others, one_to_one.organizer),
            (1, OrganizerSeen::Missing)
        );
        assert_eq!(
            (one_to_one.answer, one_to_one.me_attendee),
            (Answer::Accepted, true)
        );
        // Listed by URL: counted once.
        let listed = people(&[me(), kari.clone()], Some(&kari));
        assert_eq!(
            (listed.others, listed.organizer),
            (1, OrganizerSeen::Listed)
        );
        // Another URL form for the same person, matched by name.
        let x500 = person("x500:/o=exchangelabs/cn=kari", "Kari Nordmann");
        let by_name = people(&[me(), kari.clone()], Some(&x500));
        assert_eq!(
            (by_name.others, by_name.organizer),
            (1, OrganizerSeen::Listed)
        );
        // No URL and an unknown name: one more person.
        let unnamed = people(&[me(), kari.clone()], Some(&person("", "Ola")));
        assert_eq!(
            (unnamed.others, unnamed.organizer),
            (2, OrganizerSeen::Missing)
        );
        // Nobody listed at all, someone else organising: not the user's.
        let theirs = people(&[], Some(&kari));
        assert_eq!((theirs.others, theirs.answer), (1, Answer::NotInvited));
    }

    #[test]
    fn the_user_as_organizer_and_groups() {
        let kari = person("mailto:kari@example.com", "Kari");
        let organised = people(std::slice::from_ref(&kari), Some(&me()));
        assert_eq!(
            (
                organised.others,
                organised.answer,
                organised.me_organizer,
                organised.organizer
            ),
            (1, Answer::Organizer, true, OrganizerSeen::Missing)
        );
        // Invited through a group address: the group isn't a person and the
        // user has no entry, so only the organizer makes it G, and it isn't P.
        let team = Person {
            kind: PersonKind::Group,
            ..person("mailto:team@example.com", "Team")
        };
        let room = Person {
            kind: PersonKind::Room,
            ..person("mailto:room@example.com", "Room")
        };
        let via_group = people(&[team, room], Some(&kari));
        assert_eq!(
            (
                via_group.others,
                via_group.groups,
                via_group.rooms,
                via_group.attendees
            ),
            (1, 1, 1, 2)
        );
        assert!(!via_group.me_attendee && !via_group.me_organizer);
        assert_eq!(people(&[], None).answer, Answer::NoAttendees);
    }

    #[test]
    fn google_uids_name_a_google_account() {
        assert_eq!(provider_from_uids("unknown", "caldav", 6, 10), "google");
        assert_eq!(provider_from_uids("unknown", "caldav", 5, 10), "unknown");
        assert_eq!(provider_from_uids("icloud", "caldav", 9, 10), "icloud");
        assert_eq!(provider_from_uids("unknown", "exchange", 9, 10), "unknown");
        assert_eq!(provider_from_uids("unknown", "caldav", 0, 0), "unknown");
    }

    #[test]
    fn labels_never_carry_titles() {
        let scan = scan();
        assert_eq!(scan.calendar_label(Some(2)), "calendar 3");
        assert_eq!(scan.account_label(Some(2)), "exchange 1");
        assert_eq!(scan.account_label(None), "no account");
        assert_eq!(scan.account_type(Some(0)), "caldav · google");
        assert_eq!(scan.account_type(None), "no account");
        assert_eq!(scan.weeks(), 4.0);
    }
}

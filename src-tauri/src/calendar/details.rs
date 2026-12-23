//! What a note shows of its meeting: read from the calendar each time it is
//! shown, and never stored or logged.

use serde::Serialize;

use super::event::{one_line, Answer, Event};
use super::links;
use crate::html_text::html_to_text;

/// How an invitation names someone. Either can be missing, and the name is
/// often their address.
#[cfg_attr(test, derive(Clone))]
pub(crate) struct Contact {
    pub name: Option<String>,
    /// A `mailto:` link, for most.
    pub url: Option<String>,
}

/// One copy of the occurrence, with what only its note reads.
#[cfg_attr(test, derive(Clone))]
pub(crate) struct Invitation {
    pub event: Event,
    /// Who `event.guests` are, in the same order.
    pub guests: Vec<Contact>,
    pub organizer: Option<Contact>,
    pub url: Option<String>,
    pub location: Option<String>,
    pub notes: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(Debug, PartialEq))]
pub(crate) struct Details {
    /// On one line, and empty for an event without one.
    pub title: String,
    /// Epoch milliseconds.
    pub starts_at: i64,
    pub ends_at: i64,
    pub cancelled: bool,
    /// The call's, as it can be opened.
    pub link: Option<String>,
    pub people: Vec<Person>,
    /// Plain text, and empty without one.
    pub agenda: String,
}

/// Someone invited, or the organizer.
#[derive(Serialize)]
#[cfg_attr(test, derive(Debug, PartialEq))]
pub(crate) struct Person {
    /// Empty when the invitation has only their address.
    pub name: String,
    pub address: String,
    pub organizer: bool,
    pub declined: bool,
}

/// What to show of the occurrence `copies` are of. `None` without any.
pub(crate) fn details(mut copies: Vec<Invitation>) -> Option<Details> {
    copies.sort_by_cached_key(|copy| copy.event.rank());
    let link = copies.iter().find_map(|copy| {
        let texts = [&copy.url, &copy.location, &copy.notes];
        links::link(texts.into_iter().flatten().map(String::as_str))
    });
    let agenda = copies.iter().filter_map(|copy| copy.notes.as_deref()).map(agenda).find(|a| !a.is_empty());
    let shown = copies.first()?;
    Some(Details {
        title: one_line(&shown.event.title),
        starts_at: shown.event.starts_at,
        ends_at: shown.event.ends_at,
        cancelled: shown.event.cancelled,
        link,
        people: people(shown),
        agenda: agenda.unwrap_or_default(),
    })
}

/// Everyone on the invitation but the rooms, and the organizer, whom some
/// accounts leave out of it.
fn people(invitation: &Invitation) -> Vec<Person> {
    let guests = invitation.event.guests.iter().zip(&invitation.guests).filter(|(guest, _)| !guest.place);
    let mut people: Vec<Person> = guests
        .filter_map(|(guest, contact)| {
            Some(Person { declined: guest.answer == Answer::Declined, ..Person::named(contact)? })
        })
        .collect();
    if let Some(organizer) = invitation.organizer.as_ref().and_then(Person::named) {
        match people.iter_mut().find(|person| person.is(&organizer)) {
            Some(guest) => guest.organizer = true,
            None => people.insert(0, Person { organizer: true, ..organizer }),
        }
    }
    people
}

impl Person {
    /// `None` when there is nothing to call them.
    fn named(contact: &Contact) -> Option<Self> {
        let mut name = one_line(contact.name.as_deref().unwrap_or_default());
        let url = contact.url.as_deref().unwrap_or_default();
        let mut address = url.strip_prefix("mailto:").unwrap_or_default().to_owned();
        if name.contains('@') {
            let given = std::mem::take(&mut name);
            if address.is_empty() {
                address = given;
            }
        }
        let known = !name.is_empty() || !address.is_empty();
        known.then_some(Person { name, address, organizer: false, declined: false })
    }

    fn is(&self, other: &Person) -> bool {
        let same = |a: &str, b: &str| !a.is_empty() && a.to_lowercase() == b.to_lowercase();
        same(&self.address, &other.address) || same(&self.name, &other.name)
    }
}

/// What the organizer wrote, without the text a call service puts between
/// lines of its own.
fn agenda(notes: &str) -> String {
    let text = if is_markup(notes) { html_to_text(notes) } else { notes.to_owned() };
    // The parts, each with the line it comes after.
    let mut parts: Vec<(&str, Vec<&str>)> = vec![("", Vec::new())];
    for line in text.lines().map(str::trim_end) {
        match parts.last_mut() {
            Some((_, part)) if !is_rule(line) => part.push(line),
            _ => parts.push((line, Vec::new())),
        }
    }
    let mut written: Vec<&str> = Vec::new();
    let mut rest = &parts[..];
    while let [(line, part), after @ ..] = rest {
        rest = after;
        if !line.is_empty() && is_from_service(&part.join("\n")) {
            // It goes on to the next line like that one, and can have others in it.
            let end = after.iter().position(|(other, _)| other == line);
            rest = &after[end.unwrap_or_default()..];
        } else {
            written.extend(part);
        }
    }
    let mut agenda = String::new();
    for line in written {
        if !line.is_empty() || !agenda.ends_with("\n\n") {
            agenda.push_str(line);
            agenda.push('\n');
        }
    }
    agenda.trim().to_owned()
}

/// Whether a tag is closed or breaks a line in it. A plain invitation writes
/// links as `<https://…>`.
fn is_markup(text: &str) -> bool {
    text.split('<').skip(1).filter_map(|rest| rest.split_once('>')).any(|(tag, _)| {
        let closed = tag.strip_prefix('/').is_some_and(|name| name.starts_with(|c: char| c.is_ascii_alphabetic()));
        closed || matches!(tag, "br" | "br/" | "br /")
    })
}

/// The line Google Meet or Teams draws around its text.
fn is_rule(line: &str) -> bool {
    line.starts_with("-::~") || (line.len() >= 20 && line.bytes().all(|b| b == b'_'))
}

fn is_from_service(part: &str) -> bool {
    links::call([part]).is_some() || part.to_lowercase().contains("teams.microsoft.com/")
}

#[cfg(test)]
pub(crate) mod fixture {
    use super::super::event::fixture::{KARI, ME};
    use super::super::event::{fixture, Event};
    use super::*;

    pub(crate) fn contact(name: &str, address: &str) -> Contact {
        Contact { name: Some(name.to_owned()), url: Some(format!("mailto:{address}")) }
    }

    pub(crate) fn ola() -> Contact {
        contact("Ola Nordmann", "ola@example.com")
    }

    pub(crate) fn kari() -> Contact {
        contact("Kari Hansen", "kari@example.com")
    }

    /// The user's own half hour with Kari, who called it.
    pub(crate) fn invitation(key: &str, starts_at: i64) -> Invitation {
        Invitation {
            event: Event { guests: vec![ME, KARI], ..fixture::meeting(key, starts_at) },
            guests: vec![ola(), kari()],
            organizer: Some(kari()),
            url: None,
            location: None,
            notes: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::event::fixture::{hold, meeting, KARI, ME, NOT_ME, ROOM};
    use super::super::event::Rights;
    use super::fixture::*;
    use super::*;

    const TEN: i64 = 10 * 3_600_000;

    fn shown(copy: Invitation) -> Details {
        details(vec![copy]).unwrap()
    }

    fn with_notes(notes: &str) -> Invitation {
        Invitation { notes: Some(notes.to_owned()), ..invitation("a", TEN) }
    }

    fn person(name: &str, address: &str) -> Person {
        Person { name: name.to_owned(), address: address.to_owned(), organizer: false, declined: false }
    }

    #[test]
    fn an_occurrence_no_longer_in_the_calendar_has_nothing_to_show() {
        assert_eq!(details(Vec::new()), None);
    }

    #[test]
    fn the_time_and_title_are_the_events() {
        let event = Event { title: " Weekly\n sync ".to_owned(), ..meeting("a", TEN) };
        let found = shown(Invitation { event, ..invitation("a", TEN) });
        assert_eq!((found.title.as_str(), found.starts_at, found.ends_at), ("Weekly sync", TEN, TEN + 1_800_000));
        assert!(!found.cancelled);
        let off = Event { cancelled: true, ..meeting("a", TEN) };
        assert!(shown(Invitation { event: off, ..invitation("a", TEN) }).cancelled);
    }

    #[test]
    fn everyone_invited_is_there_and_rooms_are_not() {
        let event = Event { guests: vec![ME, ROOM, KARI], ..meeting("a", TEN) };
        let guests = vec![ola(), contact("Fjorden", "fjorden@example.com"), kari()];
        let found = shown(Invitation { event, guests, ..invitation("a", TEN) });
        assert_eq!(
            found.people,
            [
                person("Ola Nordmann", "ola@example.com"),
                Person { organizer: true, ..person("Kari Hansen", "kari@example.com") },
            ]
        );
    }

    #[test]
    fn an_organizer_the_guest_list_leaves_out_comes_first() {
        let event = Event { guests: vec![ME], ..meeting("a", TEN) };
        let alone = Invitation { event, guests: vec![ola()], ..invitation("a", TEN) };
        let people = shown(alone).people;
        assert_eq!(people[0], Person { organizer: true, ..person("Kari Hansen", "kari@example.com") });
        assert_eq!(people.len(), 2);
    }

    #[test]
    fn an_organizer_is_the_guest_with_their_address_or_their_name() {
        for organizer in [
            contact("Hansen, Kari", "Kari@Example.com"),
            Contact { name: Some("Kari Hansen".to_owned()), url: Some("/principals/kari".to_owned()) },
        ] {
            let people = shown(Invitation { organizer: Some(organizer), ..invitation("a", TEN) }).people;
            assert_eq!(people.iter().map(|p| p.organizer).collect::<Vec<_>>(), [false, true]);
        }
    }

    #[test]
    fn someone_known_only_by_an_address_has_no_name() {
        let named = |contact: Contact| {
            shown(Invitation { guests: vec![ola(), contact], organizer: None, ..invitation("a", TEN) }).people
        };
        for contact in [
            contact("kari@example.com", "kari@example.com"),
            contact("  ", "kari@example.com"),
            Contact { name: None, ..kari() },
        ] {
            assert_eq!(named(contact)[1], person("", "kari@example.com"));
        }
        // An address where the name should be, and none where it should be.
        let misplaced = Contact { name: Some("kari@example.com".to_owned()), url: None };
        assert_eq!(named(misplaced)[1], person("", "kari@example.com"));
        assert_eq!(named(Contact { name: None, url: None }).len(), 1);
    }

    #[test]
    fn someone_who_said_no_is_marked() {
        let event = Event { guests: vec![NOT_ME, KARI], ..meeting("a", TEN) };
        let people = shown(Invitation { event, ..invitation("a", TEN) }).people;
        assert_eq!(people.iter().map(|p| p.declined).collect::<Vec<_>>(), [true, false]);
    }

    #[test]
    fn the_fullest_copy_is_shown_with_what_another_adds() {
        let bare = |key: &str| Invitation {
            event: Event { title: "Busy".to_owned(), ..hold(key, TEN) },
            guests: Vec::new(),
            organizer: None,
            ..invitation(key, TEN)
        };
        let copy = Invitation {
            location: Some("https://zoom.us/j/1".to_owned()),
            notes: Some("Budget".to_owned()),
            ..bare("copy")
        };
        for copies in [vec![copy.clone(), invitation("a", TEN)], vec![invitation("a", TEN), copy]] {
            let found = details(copies).unwrap();
            assert_eq!((found.title.as_str(), found.people.len()), ("Weekly sync", 2));
            assert_eq!(found.link.as_deref(), Some("https://zoom.us/j/1"));
            assert_eq!(found.agenda, "Budget");
        }
        // A calendar the user only sees can still have the time it was moved from.
        let stale = Event { rights: Rights::ReadOnly, ..meeting("a", TEN) };
        let copies = vec![Invitation { event: stale, ..invitation("a", TEN) }, invitation("a", 2 * TEN)];
        assert_eq!(details(copies).unwrap().starts_at, 2 * TEN);
    }

    #[test]
    fn the_agenda_is_what_the_organizer_wrote() {
        const GOOGLE: &str = "-::~:~::~:~:~:~:~:~:~:~:~:~:~:~:~::~:~::-";
        let google = format!(
            "1. Budget\n2. Hiring\n\n{GOOGLE}\nJoin with Google Meet: https://meet.google.com/abc-defg-hij\n\
             Or dial: (NO) +47 21 00 00 00 PIN: 123456789#\n\nPlease do not edit this section.\n{GOOGLE}"
        );
        assert_eq!(shown(with_notes(&google)).agenda, "1. Budget\n2. Hiring");

        let line = "_".repeat(80);
        let teams = format!(
            "Budget\r\n\r\n{line}\r\nMicrosoft Teams Trenger du hjelp?<https://aka.ms/JoinTeamsMeeting>\r\n\
             Bli med på møtet nå<https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0>\r\n\
             Møte-ID: 123 456 789\r\n________________________________\r\n\
             For arrangører: Møtealternativer<https://teams.microsoft.com/meetingOptions/?x=1>\r\n{line}\r\n\r\nTa med PC"
        );
        assert_eq!(shown(with_notes(&teams)).agenda, "Budget\n\nTa med PC");
        // Nothing but the service's own text is no agenda.
        let only = format!("{GOOGLE}\nhttps://meet.google.com/abc-defg-hij\n{GOOGLE}");
        assert_eq!(shown(with_notes(&only)).agenda, "");
    }

    #[test]
    fn a_services_text_ends_at_a_line_like_its_first() {
        let (line, short) = ("_".repeat(80), "_".repeat(32));
        let teams = format!(
            "{line}<br><a href=\"https://teams.microsoft.com/l/meetup-join/1\">https://teams.microsoft.com/l/meetup-join/1</a>\
             <br>{short}<br><a href=\"https://aka.ms/x\">Trenger du hjelp?</a> For arrangører<br>{line}"
        );
        assert_eq!(shown(with_notes(&format!("Budget<br>{teams}<br>Ta med PC"))).agenda, "Budget\nTa med PC");
        // Mail between shorter lines is the organizer's, before it and after.
        let mail = format!("Fra: Ola<br>{short}<br>Fra: Kari");
        assert_eq!(
            shown(with_notes(&format!("Budget<br>{short}<br>{mail}<br>{teams}<br>{short}<br>{mail}"))).agenda,
            "Budget\nFra: Ola\nFra: Kari\nFra: Ola\nFra: Kari"
        );
    }

    #[test]
    fn a_link_to_the_call_hides_nothing_the_organizer_wrote_first() {
        const GOOGLE: &str = "-::~:~::~:~:~:~:~::~:~::-";
        let notes = format!("1. Budget\n2. Hiring\nhttps://meet.google.com/abc-defg-hij\n{GOOGLE}\nJoin: https://meet.google.com/abc-defg-hij\n{GOOGLE}");
        assert_eq!(shown(with_notes(&notes)).agenda, "1. Budget\n2. Hiring\nhttps://meet.google.com/abc-defg-hij");
    }

    #[test]
    fn a_line_the_organizer_drew_hides_nothing() {
        let line = "_".repeat(30);
        let drawn = format!("Budget\n{line}\nHiring");
        assert_eq!(shown(with_notes(&drawn)).agenda, "Budget\nHiring");
        assert_eq!(shown(with_notes("Join here: https://zoom.us/j/1")).agenda, "Join here: https://zoom.us/j/1");
    }

    #[test]
    fn an_agenda_written_as_a_web_page_is_plain_text() {
        let page = "<p>Budget &amp; hiring</p><ul><li>2027</li></ul>Join: <a href=\"https://zoom.us/j/1?pwd=x\">here</a>";
        let found = shown(with_notes(page));
        assert_eq!(found.agenda, "Budget & hiring\n- 2027\nJoin: here");
        assert_eq!(found.link.as_deref(), Some("https://zoom.us/j/1?pwd=x"));
        // Angle brackets alone are not markup.
        for text in ["Sales < budget </3", "See <https://example.com/plan>"] {
            assert_eq!(shown(with_notes(text)).agenda, text);
        }
    }

    #[test]
    fn an_agenda_has_no_wide_gaps() {
        assert_eq!(shown(with_notes("\n\nBudget  \n\n\n\nHiring\n")).agenda, "Budget\n\nHiring");
    }
}

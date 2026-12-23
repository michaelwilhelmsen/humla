//! Finding the call in an event's text. EventKit has no field for a call's
//! link, so a call is whatever these patterns recognise.

use percent_encoding::percent_decode_str;

/// What marks a meeting link, lowercased. What follows names the call, up to
/// the link's query.
const MARKS: &[&str] = &[
    "meet.google.com/",
    "zoom.us/j/",
    "zoom.us/my/",
    "zoom.us/s/",
    "zoom.us/w/",
    "zoom.us/wc/",
    "zoomgov.com/j/",
    "zoomgov.com/my/",
    "zoomgov.com/s/",
    "zoomgov.com/w/",
    "/l/meetup-join/",
    "teams.microsoft.com/meet/",
    "teams.cloud.microsoft/meet/",
    "teams.live.com/meet/",
    "/j.php?mtid=",
    ".webex.com/meet/",
    ".webex.com/join/",
    ".webex.com/wbxmjs/",
    ".webex.com/webappng/",
    FACETIME,
    "whereby.com/",
    "meet.goto.com/",
    "app.goto.com/meeting/",
    "gotomeeting.com/join/",
    "meet.jit.si/",
    "app.slack.com/huddle/",
];

/// FaceTime names the call after the `#`.
const FACETIME: &str = "facetime.apple.com/join#";

/// The call an event links to, as what names it in the link, so two events
/// link to the same call when these are equal. The first link in `texts`
/// counts: an invitation can go on to link to the app or to phone numbers.
pub(crate) fn call<'a>(texts: impl IntoIterator<Item = &'a str>) -> Option<String> {
    texts.into_iter().find_map(|text| {
        let text = text.to_lowercase();
        // A mail filter puts the link, percent-encoded, inside one of its own.
        first(&text).or_else(|| first(&percent_decode_str(&text).decode_utf8_lossy()))
    })
}

/// The link behind [`call`], as it can be opened.
pub(crate) fn link<'a>(texts: impl IntoIterator<Item = &'a str>) -> Option<String> {
    texts.into_iter().find_map(|text| {
        let text = text.replace("&amp;", "&");
        text.split(ends_link).find(|word| call([*word]).is_some()).map(unwrapped)
    })
}

/// The link in `word`, taken out of the mail filter's or redirect's that has
/// it as a parameter.
fn unwrapped(word: &str) -> String {
    let inside = word.split(['?', '&']).filter_map(|part| part.split_once('=')).find_map(|(_, value)| {
        let value = percent_decode_str(value).decode_utf8_lossy();
        (value.starts_with("http") && call([&*value]).is_some()).then(|| value.into_owned())
    });
    let link = inside.unwrap_or_else(|| word.trim_end_matches('.').to_owned());
    match link.to_ascii_lowercase().find("http") {
        Some(at) => link[at..].to_owned(),
        None => format!("https://{link}"),
    }
}

fn ends_link(c: char) -> bool {
    c.is_whitespace() || "\"'<>()[]{},;\\".contains(c)
}

fn first(text: &str) -> Option<String> {
    MARKS
        .iter()
        .flat_map(|mark| text.match_indices(mark))
        .filter_map(|(at, mark)| Some((at, mark, name(&text[at + mark.len()..], mark)?)))
        .min()
        .map(|(_, mark, name)| format!("{mark}{name}"))
}

/// What names the call after its mark, if anything does.
fn name<'a>(rest: &'a str, mark: &str) -> Option<&'a str> {
    let ends = |c: char| ends_link(c) || (mark != FACETIME && "?#&".contains(c));
    let name = rest.split(ends).next()?.trim_end_matches(['.', '/']);
    (!name.is_empty()).then_some(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_service_is_recognised() {
        for link in [
            "https://meet.google.com/abc-defg-hij",
            "https://us06web.zoom.us/j/81234567890?pwd=x",
            "https://zoom.us/my/someone",
            "https://acme.zoomgov.com/j/1612345678",
            "https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0",
            "https://teams.microsoft.com/meet/1234567890?p=abc",
            "https://teams.live.com/meet/9876543210",
            "https://acme.webex.com/acme/j.php?MTID=m123",
            "https://acme.webex.com/meet/someone",
            "https://whereby.com/acme-standup",
            "https://facetime.apple.com/join#v=1&p=abc",
            "https://meet.goto.com/123456789",
            "https://global.gotomeeting.com/join/123456789",
            "https://meet.jit.si/AcmeRoom",
            "https://app.slack.com/huddle/T123/C456",
        ] {
            assert!(call([link]).is_some(), "{link}");
        }
    }

    #[test]
    fn other_text_is_not_a_call() {
        for text in [
            "",
            "Møterom Fjorden, 3. etg",
            "Microsoft Teams Meeting",
            "https://zoom.us/signin",
            "https://whereby.com/",
            "https://example.com/zoom",
            "Learn more about Meet at: https://support.google.com/a/users/answer/9282720",
            "https://teams.microsoft.com/_#/calendarv2",
            "Need help? Go to https://help.webex.com",
        ] {
            assert_eq!(call([text]), None, "{text}");
        }
    }

    #[test]
    fn one_call_is_the_same_however_it_is_written() {
        let google = "-::~:~::~:~::-\nJoin with Google Meet: https://meet.google.com/xyz-abcd-efg\n\
                      Learn more about Meet at: https://support.google.com/a/users/answer/9282720";
        assert_eq!(call([google]), call(["https://meet.google.com/xyz-abcd-efg?authuser=1"]));
        assert_eq!(call([google]), call(["Fjorden", "Vi møtes på https://Meet.google.com/xyz-abcd-efg."]));
        assert_eq!(
            call(["https://us06web.zoom.us/j/81234567890?pwd=x"]),
            call(["<a href=\"https://www.google.com/url?q=https://zoom.us/j/81234567890&amp;sa=D\">Join</a>"])
        );
    }

    #[test]
    fn a_link_wrapped_by_a_mail_filter_is_the_same_call() {
        for (wrapped, plain) in [
            (
                "https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fteams.microsoft.com%2Fl%2Fmeetup-join%2F19%253ameeting_abc%2540thread.v2%2F0%3Fcontext%3D%257b%257d&data=05%7C02&reserved=0",
                "https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%7d",
            ),
            (
                "https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fmeet.google.com%2Fabc-defg-hij&data=05%7C02",
                "https://meet.google.com/abc-defg-hij",
            ),
        ] {
            assert!(call([wrapped]).is_some());
            assert_eq!(call([wrapped]), call([plain]));
        }
    }

    #[test]
    fn a_link_keeps_all_it_takes_to_open_it() {
        for (text, opens) in [
            ("Join with Google Meet: https://meet.google.com/abc-defg-hij\nMore: https://support.google.com", "https://meet.google.com/abc-defg-hij"),
            ("Møterom Fjorden, https://us06web.zoom.us/j/81234567890?pwd=AbC.1&from=addon", "https://us06web.zoom.us/j/81234567890?pwd=AbC.1&from=addon"),
            ("Bli med nå<https://teams.microsoft.com/l/meetup-join/19%3ameeting_AbC%40thread.v2/0?context=%7b%22Tid%22%7d>", "https://teams.microsoft.com/l/meetup-join/19%3ameeting_AbC%40thread.v2/0?context=%7b%22Tid%22%7d"),
            ("Vi møtes på https://Meet.google.com/xyz-abcd-efg.", "https://Meet.google.com/xyz-abcd-efg"),
            ("Lenke:https://whereby.com/Acme", "https://whereby.com/Acme"),
            ("meet.google.com/abc-defg-hij", "https://meet.google.com/abc-defg-hij"),
            ("https://facetime.apple.com/join#v=1&p=AbC", "https://facetime.apple.com/join#v=1&p=AbC"),
            ("https://acme.webex.com/acme/j.php?MTID=m123", "https://acme.webex.com/acme/j.php?MTID=m123"),
        ] {
            assert_eq!(link([text]).as_deref(), Some(opens));
        }
        assert_eq!(link(["Fjorden", "https://zoom.us/signin"]), None);
        assert_eq!(link(["Fjorden", "https://zoom.us/j/1"]).as_deref(), Some("https://zoom.us/j/1"));
    }

    #[test]
    fn a_link_comes_out_of_the_one_around_it() {
        for (around, inside) in [
            (
                "<a href=\"https://zoom.us/j/81234567890?pwd=AbC&amp;from=addon\">Join</a>",
                "https://zoom.us/j/81234567890?pwd=AbC&from=addon",
            ),
            (
                "https://www.google.com/url?q=https://zoom.us/j/81234567890&amp;sa=D",
                "https://zoom.us/j/81234567890",
            ),
            (
                "https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fteams.microsoft.com%2Fl%2Fmeetup-join%2F19%253ameeting_AbC%2540thread.v2%2F0%3Fcontext%3D%257b%257d&data=05%7C02&reserved=0",
                "https://teams.microsoft.com/l/meetup-join/19%3ameeting_AbC%40thread.v2/0?context=%7b%7d",
            ),
        ] {
            assert_eq!(link([around]).as_deref(), Some(inside));
        }
    }

    #[test]
    fn two_calls_stay_apart() {
        for (one, other) in [
            ("https://meet.google.com/abc-defg-hij", "https://meet.google.com/xyz-abcd-efg"),
            ("https://acme.webex.com/acme/j.php?MTID=m123", "https://acme.webex.com/acme/j.php?MTID=m456"),
            ("https://facetime.apple.com/join#v=1&p=abc", "https://facetime.apple.com/join#v=1&p=def"),
        ] {
            assert_ne!(call([one]), call([other]));
        }
    }

    #[test]
    fn links_every_invitation_carries_do_not_name_the_call() {
        let invitation = |id| {
            format!("Join: https://meet.goto.com/{id}\nGet the app now: https://meet.goto.com/install")
        };
        assert_ne!(call([invitation(123456789).as_str()]), call([invitation(987654321).as_str()]));
    }
}

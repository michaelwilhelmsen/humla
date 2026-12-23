//! Finding a call in an event's text. EventKit has no conference-link field
//! (#287 §3), so a link is whatever these patterns recognise in `url`,
//! `location` or `notes`. "No link" means "no link recognised".

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Field {
    Url,
    Location,
    Notes,
}

impl Field {
    pub fn name(self) -> &'static str {
        match self {
            Field::Url => "url",
            Field::Location => "location",
            Field::Notes => "notes",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Hit {
    pub service: &'static str,
    pub field: Field,
    /// Only a phrase such as "Microsoft Teams Meeting" in the location, no URL.
    pub text_only: bool,
}

impl Hit {
    /// Where it was found: `notes`, `location`, `location-text`, `url`.
    pub fn place(self) -> String {
        if self.text_only {
            format!("{}-text", self.field.name())
        } else {
            self.field.name().to_string()
        }
    }
}

/// Lowercased substrings that mark a meeting link, per service.
const URL_PATTERNS: &[(&str, &[&str])] = &[
    ("meet", &["meet.google.com/"]),
    (
        "zoom",
        &[
            "zoom.us/j/",
            "zoom.us/my/",
            "zoom.us/s/",
            "zoom.us/w/",
            "zoom.us/wc/",
            "zoomgov.com/j/",
            "zoomgov.com/my/",
            "zoomgov.com/s/",
            "zoomgov.com/w/",
        ],
    ),
    (
        "teams",
        &[
            "teams.microsoft.com/l/meetup-join",
            "teams.microsoft.com/meet/",
            "teams.live.com/",
        ],
    ),
    ("webex", &[".webex.com/"]),
    ("whereby", &["whereby.com/"]),
    ("facetime", &["facetime.apple.com/join"]),
    ("chime", &["chime.aws/"]),
    (
        "gotomeeting",
        &[
            "gotomeeting.com/join",
            "meet.goto.com/",
            "app.goto.com/meeting",
        ],
    ),
    ("bluejeans", &["bluejeans.com/"]),
    ("jitsi", &["meet.jit.si/"]),
    ("skype", &["join.skype.com/", "meet.lync.com/"]),
    ("slack", &["app.slack.com/huddle/"]),
];

/// Phrases a calendar writes into the location instead of a link, matched
/// lowercased. "microsoft teams" also catches localised forms such as
/// "Microsoft Teams-møte".
const LOCATION_PHRASES: &[(&str, &str)] = &[
    ("teams", "microsoft teams"),
    ("meet", "google meet"),
    ("zoom", "zoom meeting"),
    ("webex", "webex"),
    ("facetime", "facetime"),
];

/// Every service found, per field, in field order (url, location, notes).
pub fn detect(url: Option<&str>, location: Option<&str>, notes: Option<&str>) -> Vec<Hit> {
    let mut hits = Vec::new();
    for (field, text) in [
        (Field::Url, url),
        (Field::Location, location),
        (Field::Notes, notes),
    ] {
        let Some(text) = text else { continue };
        let lower = text.to_lowercase();
        for (service, patterns) in URL_PATTERNS {
            if patterns.iter().any(|p| lower.contains(p)) {
                hits.push(Hit {
                    service,
                    field,
                    text_only: false,
                });
            }
        }
        if field == Field::Location {
            for (service, phrase) in LOCATION_PHRASES {
                let linked = hits
                    .iter()
                    .any(|h| h.field == field && h.service == *service);
                if !linked && lower.contains(phrase) {
                    hits.push(Hit {
                        service,
                        field,
                        text_only: true,
                    });
                }
            }
        }
    }
    hits
}

/// The service the CSV names: the first link found (url, then location, then
/// notes), else the first phrase.
pub fn primary(hits: &[Hit]) -> Option<&'static str> {
    hits.iter()
        .find(|h| !h.text_only)
        .or_else(|| hits.first())
        .map(|h| h.service)
}

/// Where links were found, e.g. `location-text;notes`.
pub fn places(hits: &[Hit]) -> String {
    let mut places: Vec<String> = hits.iter().map(|h| h.place()).collect();
    places.sort();
    places.dedup();
    places.join(";")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn services(hits: &[Hit]) -> Vec<(&'static str, String)> {
        hits.iter().map(|h| (h.service, h.place())).collect()
    }

    #[test]
    fn each_service_is_recognised() {
        let cases = [
            ("https://meet.google.com/abc-defg-hij", "meet"),
            ("https://us06web.zoom.us/j/81234567890?pwd=x", "zoom"),
            ("https://zoom.us/my/someone", "zoom"),
            ("https://acme.zoomgov.com/j/1612345678", "zoom"),
            (
                "https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0",
                "teams",
            ),
            ("https://teams.microsoft.com/meet/1234567890?p=abc", "teams"),
            ("https://teams.live.com/meet/9876543210", "teams"),
            ("https://acme.webex.com/acme/j.php?MTID=m123", "webex"),
            ("https://whereby.com/acme-standup", "whereby"),
            ("https://facetime.apple.com/join#v=1&p=abc", "facetime"),
            ("https://chime.aws/1234567890", "chime"),
            ("https://meet.goto.com/123456789", "gotomeeting"),
            (
                "https://global.gotomeeting.com/join/123456789",
                "gotomeeting",
            ),
            ("https://bluejeans.com/123456789", "bluejeans"),
            ("https://meet.jit.si/AcmeRoom", "jitsi"),
            ("https://join.skype.com/AbCdEf", "skype"),
            ("https://app.slack.com/huddle/T123/C456", "slack"),
        ];
        for (text, service) in cases {
            let hits = detect(Some(text), None, None);
            assert_eq!(primary(&hits), Some(service), "{text}");
        }
    }

    #[test]
    fn each_field_is_searched() {
        let link = "Join: https://meet.google.com/abc-defg-hij";
        assert_eq!(
            services(&detect(Some(link), None, None)),
            [("meet", "url".to_string())]
        );
        assert_eq!(
            services(&detect(None, Some(link), None)),
            [("meet", "location".to_string())]
        );
        assert_eq!(
            services(&detect(None, None, Some(link))),
            [("meet", "notes".to_string())]
        );
    }

    #[test]
    fn google_description_text_lands_in_notes() {
        let notes = "-::~:~::~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~::~:~::-\n\
                     Join with Google Meet: https://meet.google.com/xyz-abcd-efg\n\
                     Learn more about Meet at: https://support.google.com/a/users/answer/9282720";
        let hits = detect(None, None, Some(notes));
        assert_eq!(services(&hits), [("meet", "notes".to_string())]);
    }

    #[test]
    fn teams_phrase_in_the_location_counts_as_a_call() {
        for location in [
            "Microsoft Teams Meeting",
            "Microsoft Teams-møte",
            "Réunion Microsoft Teams",
        ] {
            let hits = detect(None, Some(location), None);
            assert_eq!(
                services(&hits),
                [("teams", "location-text".to_string())],
                "{location}"
            );
        }
        // A link in the notes is the primary; the phrase is still reported.
        let hits = detect(
            None,
            Some("Microsoft Teams Meeting"),
            Some("https://teams.microsoft.com/l/meetup-join/19%3a"),
        );
        assert_eq!(primary(&hits), Some("teams"));
        assert_eq!(places(&hits), "location-text;notes");
    }

    #[test]
    fn a_phrase_beside_its_own_link_is_not_counted_twice() {
        let hits = detect(
            None,
            Some("Webex: https://acme.webex.com/meet/someone"),
            None,
        );
        assert_eq!(services(&hits), [("webex", "location".to_string())]);
    }

    #[test]
    fn rooms_addresses_and_lookalikes_are_not_calls() {
        for text in [
            "Møterom Fjorden, 3. etg",
            "Storgata 1, 0155 Oslo",
            "https://zoom.us/signin",
            "https://example.com/zoom",
            "Learn more about Meet at: https://support.google.com/a/users/answer/9282720",
            "https://teams.microsoft.com/_#/calendarv2",
        ] {
            assert!(
                detect(Some(text), Some(text), Some(text)).is_empty(),
                "{text}"
            );
        }
        assert_eq!(primary(&[]), None);
        assert_eq!(places(&[]), "");
    }
}

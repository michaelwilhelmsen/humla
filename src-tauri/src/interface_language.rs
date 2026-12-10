//! The language of Humla's own interface (#274), apart from a meeting's
//! language. The user's choice wins, then a managed profile's
//! `interface_language`, then the first of the Mac's preferred languages that
//! Humla has, then English. Mirrored by `INTERFACE_LOCALES` in
//! `src/lib/locale.ts`.

use crate::{db, org_policy};
use rusqlite::Connection;

/// The `settings` key; unset means match macOS.
pub const SETTING: &str = "interface_language";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Locale {
    En,
    Nb,
    ZhHans,
}

impl Locale {
    pub const ALL: [Locale; 3] = [Locale::En, Locale::Nb, Locale::ZhHans];

    pub fn tag(self) -> &'static str {
        match self {
            Locale::En => "en",
            Locale::Nb => "nb",
            Locale::ZhHans => "zh-Hans",
        }
    }

    /// A BCP 47 tag as macOS or a profile writes it (`nb-NO`, `zh-Hans-CN`,
    /// `zh_CN`), or `None` for a language Humla doesn't have. Every Norwegian
    /// reads as Bokmål; Traditional Chinese is not Simplified.
    pub fn from_tag(tag: &str) -> Option<Locale> {
        let lower = tag.trim().replace('_', "-").to_ascii_lowercase();
        let mut parts = lower.split('-');
        match parts.next()? {
            "en" => Some(Locale::En),
            "nb" | "no" | "nn" => Some(Locale::Nb),
            "zh" => {
                let rest: Vec<&str> = parts.collect();
                let traditional = rest.iter().any(|p| matches!(*p, "hant" | "tw" | "hk" | "mo"));
                (!traditional).then_some(Locale::ZhHans)
            }
            _ => None,
        }
    }
}

pub fn resolve(choice: Option<&str>, managed: Option<&str>, preferred: &[String]) -> Locale {
    choice
        .and_then(Locale::from_tag)
        .or_else(|| managed.and_then(Locale::from_tag))
        .or_else(|| preferred.iter().find_map(|t| Locale::from_tag(t)))
        .unwrap_or(Locale::En)
}

/// The interface language right now.
pub fn current(conn: &Connection) -> Locale {
    let choice = db::get_setting(conn, SETTING).ok().flatten();
    let managed = org_policy::managed().interface_language;
    resolve(choice.as_deref(), managed.as_deref(), &preferred_languages())
}

/// The Mac's preferred languages, most preferred first.
#[cfg(target_os = "macos")]
fn preferred_languages() -> Vec<String> {
    use core_foundation::array::CFArray;
    use core_foundation::base::TCFType;
    use core_foundation::string::CFString;
    use core_foundation_sys::locale::CFLocaleCopyPreferredLanguages;

    // SAFETY: the copy is owned by us (the create rule) and holds CFStrings.
    let langs: CFArray<CFString> = unsafe {
        let raw = CFLocaleCopyPreferredLanguages();
        if raw.is_null() {
            return Vec::new();
        }
        CFArray::wrap_under_create_rule(raw)
    };
    langs.iter().map(|s| s.to_string()).collect()
}

#[cfg(not(target_os = "macos"))]
fn preferred_languages() -> Vec<String> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn prefs(tags: &[&str]) -> Vec<String> {
        tags.iter().map(|t| t.to_string()).collect()
    }

    #[test]
    fn reads_the_tags_macos_writes() {
        assert_eq!(Locale::from_tag("nb-NO"), Some(Locale::Nb));
        assert_eq!(Locale::from_tag("nn-NO"), Some(Locale::Nb));
        assert_eq!(Locale::from_tag("no"), Some(Locale::Nb));
        assert_eq!(Locale::from_tag("en-GB"), Some(Locale::En));
        assert_eq!(Locale::from_tag("zh-Hans-NO"), Some(Locale::ZhHans));
        assert_eq!(Locale::from_tag("zh_CN"), Some(Locale::ZhHans));
        assert_eq!(Locale::from_tag("zh"), Some(Locale::ZhHans));
        assert_eq!(Locale::from_tag("zh-Hant-TW"), None);
        assert_eq!(Locale::from_tag("zh-HK"), None);
        assert_eq!(Locale::from_tag("sv-SE"), None);
        assert_eq!(Locale::from_tag(""), None);
    }

    #[test]
    fn tags_round_trip() {
        for l in Locale::ALL {
            assert_eq!(Locale::from_tag(l.tag()), Some(l));
        }
    }

    #[test]
    fn the_users_choice_wins() {
        assert_eq!(resolve(Some("en"), Some("nb"), &prefs(&["zh-Hans"])), Locale::En);
    }

    #[test]
    fn a_profile_sets_the_default() {
        assert_eq!(resolve(None, Some("nb"), &prefs(&["en-US"])), Locale::Nb);
        assert_eq!(resolve(Some(""), Some("nb"), &prefs(&["en-US"])), Locale::Nb);
    }

    #[test]
    fn otherwise_the_first_preferred_language_humla_has() {
        assert_eq!(resolve(None, None, &prefs(&["sv-SE", "nb-NO", "en-US"])), Locale::Nb);
        assert_eq!(resolve(None, Some("de"), &prefs(&["zh-Hant-TW", "zh-Hans-CN"])), Locale::ZhHans);
    }

    #[test]
    fn english_when_nothing_matches() {
        assert_eq!(resolve(None, None, &prefs(&["sv-SE", "de-DE"])), Locale::En);
        assert_eq!(resolve(None, None, &[]), Locale::En);
    }
}

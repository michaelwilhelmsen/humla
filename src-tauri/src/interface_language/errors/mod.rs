//! Errors a person reads and can act on, in the interface language. A
//! library's, a server's or a sidecar's own error text is spliced in as it
//! came. Settings paths use the section names the frontend catalogues have.

mod capture;
mod cloud;
mod org_admin;
mod policy;
mod providers;
mod sidecar;
mod text;
mod user_error;
mod webhook;

pub use capture::*;
pub use cloud::*;
pub use org_admin::*;
pub use policy::*;
pub use providers::*;
pub use sidecar::{sidecar_error, SidecarCode};
pub use text::ErrorText;
pub use user_error::{copilot_cli_didnt_start, CopilotFailure, GitHubProblem, LlmFailure, LlmServer, UserError};
pub use webhook::*;

use super::Locale;

/// Carried through `anyhow` as a [`UserError`], so [`localize`] finds it.
impl From<ErrorText> for anyhow::Error {
    fn from(text: ErrorText) -> Self {
        UserError::Text(text).into()
    }
}

/// A Settings path, as a message names it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SettingsPath {
    Transcription,
    Summaries,
    Chat,
    SpeakerLabels,
    Integrations,
    /// Written out in the permission rows of `text.rs`, which a test checks.
    #[cfg(test)]
    Permissions,
}

impl SettingsPath {
    pub fn get(self, locale: Locale) -> &'static str {
        match (self, locale) {
            (SettingsPath::Transcription, Locale::En) => "Settings → Transcription",
            (SettingsPath::Transcription, Locale::Nb) => "Innstillinger → Transkripsjon",
            (SettingsPath::Transcription, Locale::ZhHans) => "“设置”→“转录”",
            (SettingsPath::Summaries, Locale::En) => "Settings → Summaries",
            (SettingsPath::Summaries, Locale::Nb) => "Innstillinger → Sammendrag",
            (SettingsPath::Summaries, Locale::ZhHans) => "“设置”→“摘要”",
            (SettingsPath::Chat, Locale::En) => "Settings → Chat",
            (SettingsPath::Chat, Locale::Nb) => "Innstillinger → Chat",
            (SettingsPath::Chat, Locale::ZhHans) => "“设置”→“聊天”",
            (SettingsPath::SpeakerLabels, Locale::En) => "Settings → Transcription → Speaker labels",
            (SettingsPath::SpeakerLabels, Locale::Nb) => "Innstillinger → Transkripsjon → Talermerking",
            (SettingsPath::SpeakerLabels, Locale::ZhHans) => "“设置”→“转录”→“说话人标签”",
            (SettingsPath::Integrations, Locale::En) => "Settings → General → Integrations",
            (SettingsPath::Integrations, Locale::Nb) => "Innstillinger → Generelt → Integrasjoner",
            (SettingsPath::Integrations, Locale::ZhHans) => "“设置”→“通用”→“集成”",
            #[cfg(test)]
            (SettingsPath::Permissions, Locale::En) => "Settings → Recording → Permissions",
            #[cfg(test)]
            (SettingsPath::Permissions, Locale::Nb) => "Innstillinger → Opptak → Tillatelser",
            #[cfg(test)]
            (SettingsPath::Permissions, Locale::ZhHans) => "“设置”→“录音”→“权限”",
        }
    }
}

/// Starts a command's error whose fix is in Settings. The UI takes it off and
/// offers Settings, so it never reads the error's words to decide.
/// `SETTINGS_MARK` in `src/lib/commandError.ts` mirrors it.
pub const SETTINGS_MARK: &str = "\u{1f}settings\u{1f}";

/// `text` as a command returns it: marked when the fix is in Settings.
pub fn for_command(text: String, in_settings: bool) -> String {
    if in_settings { format!("{SETTINGS_MARK}{text}") } else { text }
}

/// A command's error text as the backend shows it itself (a notification, an
/// event, a log): the words without the mark, and whether it was marked.
pub fn unmark(text: &str) -> (&str, bool) {
    match text.strip_prefix(SETTINGS_MARK) {
        Some(rest) => (rest, true),
        None => (text, false),
    }
}

/// An error that has words in each language and says whether Settings fixes it.
pub trait Shown {
    fn text(&self, locale: Locale) -> String;
    fn fixed_in_settings(&self) -> bool;
}

/// `e` as a command returns it: in `locale`, marked when Settings fixes it.
pub fn command_text(locale: Locale, e: &impl Shown) -> String {
    for_command(e.text(locale), e.fixed_in_settings())
}

/// Whether a [`UserError`] in `e`'s chain is fixed in Settings.
pub fn in_settings(e: &anyhow::Error) -> bool {
    e.chain()
        .find_map(|cause| cause.downcast_ref::<UserError>())
        .is_some_and(UserError::fixed_in_settings)
}

/// [`localize`] as a command returns it.
pub fn localize_for_command(locale: Locale, e: &anyhow::Error) -> String {
    for_command(localize(locale, e), in_settings(e))
}

/// `e` as the UI shows it: a [`UserError`] anywhere in its chain in the
/// interface language, anything else as it reads.
pub fn localize(locale: Locale, e: &anyhow::Error) -> String {
    e.chain()
        .find_map(|cause| {
            cause.downcast_ref::<UserError>().map(|u| u.text(locale))
        })
        .unwrap_or_else(|| e.to_string())
}

/// An error as an English-reading person would see it, for tests.
#[cfg(test)]
pub(crate) trait InEnglish {
    fn in_english(&self) -> String;
}

#[cfg(test)]
impl InEnglish for anyhow::Error {
    fn in_english(&self) -> String {
        localize(Locale::En, self)
    }
}

/// [`localize`], but an error with no [`UserError`] in it keeps its whole
/// chain, as `{e:#}` writes it.
pub fn localize_chain(locale: Locale, e: &anyhow::Error) -> String {
    if e.chain().any(|c| c.is::<UserError>()) {
        localize(locale, e)
    } else {
        format!("{e:#}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::collections::HashMap;
    use std::path::Path;

    /// The catalogue's `msgid` → `msgstr` pairs that fit on one line each.
    fn catalogue(file: &str) -> HashMap<String, String> {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/locales").join(file);
        let po = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        let quoted = |line: &str, key: &str| {
            line.strip_prefix(key).and_then(|rest| rest.strip_prefix(" \"")?.strip_suffix('"')).map(String::from)
        };
        let lines: Vec<&str> = po.lines().collect();
        lines
            .windows(2)
            .filter_map(|w| Some((quoted(w[0], "msgid")?, quoted(w[1], "msgstr")?)))
            .filter(|(id, text)| !id.is_empty() && !text.is_empty())
            .collect()
    }

    /// Every error's source, where each Settings path it names is written out.
    fn error_sources() -> String {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/interface_language/errors");
        std::fs::read_dir(&dir)
            .unwrap()
            .map(|entry| std::fs::read_to_string(entry.unwrap().path()).unwrap())
            .collect()
    }

    /// The section names after each `lead` in `text`: what follows each arrow,
    /// up to the punctuation that ends the path.
    fn sections<'a>(text: &'a str, lead: &str, arrow: &str) -> Vec<&'a str> {
        text.match_indices(lead)
            .flat_map(|(at, _)| {
                let rest = &text[at + lead.len()..];
                let end = rest.find(|c: char| matches!(c, '.' | ',' | '"' | '{' | '(' | ')' | '\n')).unwrap_or(rest.len());
                rest[..end].split(arrow).skip(1).filter(|s| !s.trim().is_empty()).collect::<Vec<_>>()
            })
            .collect()
    }

    #[test]
    fn settings_paths_name_sections_the_catalogues_have() {
        let sources = error_sources();
        for (file, lead, arrow, english) in [
            ("nb.po", "Innstillinger", " → ", "Settings"),
            ("zh-Hans.po", "“设置”", "→", "Settings"),
        ] {
            let pairs = catalogue(file);
            let names: Vec<&String> = pairs.values().collect();
            let found = sections(&sources, lead, arrow);
            assert!(found.len() > 10, "{file}: found only {found:?}");
            for section in found {
                let section = match section.strip_prefix('“') {
                    Some(quoted) => quoted.split('”').next().unwrap_or_default(),
                    None => section,
                };
                assert!(
                    names.iter().any(|n| section == n.as_str() || section.starts_with(&format!("{n} "))),
                    "{file}: no section is called {section:?}"
                );
            }
            let found = sections(&sources, english, " → ");
            assert!(found.len() > 10);
            for section in found {
                assert!(
                    pairs.keys().any(|id| section == id || section.starts_with(&format!("{id} "))),
                    "no section is called {section:?} in English"
                );
            }
        }
    }

    #[test]
    fn a_settings_path_translates_each_section_as_the_catalogue_does() {
        let (nb, zh) = (catalogue("nb.po"), catalogue("zh-Hans.po"));
        for path in [
            SettingsPath::Transcription,
            SettingsPath::Summaries,
            SettingsPath::Chat,
            SettingsPath::SpeakerLabels,
            SettingsPath::Integrations,
            SettingsPath::Permissions,
        ] {
            let english: Vec<&str> = path.get(Locale::En).split(" → ").skip(1).collect();
            let expect_nb: Vec<&str> = english.iter().map(|s| nb[*s].as_str()).collect();
            let expect_zh: Vec<String> = english.iter().map(|s| format!("“{}”", zh[*s])).collect();
            assert_eq!(path.get(Locale::Nb), format!("Innstillinger → {}", expect_nb.join(" → ")));
            assert_eq!(path.get(Locale::ZhHans), format!("“设置”→{}", expect_zh.join("→")));
        }
    }

    #[test]
    fn localize_finds_a_user_error_and_leaves_others_alone() {
        let e = anyhow::Error::new(UserError::Blocked { source: "Northwind".into() });
        assert_eq!(e.in_english(), "Blocked by Northwind: processing stays on this Mac.");
        assert_eq!(e.to_string(), "blocked by Northwind");
        assert_eq!(localize(Locale::Nb, &e), blocked(Locale::Nb, "Northwind"));
        let wrapped = anyhow::Error::from(ErrorText::CopilotTooSlow).context("summary");
        assert_eq!(localize(Locale::ZhHans, &wrapped), "Copilot 响应时间过长。");
        let raw = anyhow::anyhow!("HTTP 502 from x");
        assert_eq!(localize(Locale::Nb, &raw), "HTTP 502 from x");
    }
}

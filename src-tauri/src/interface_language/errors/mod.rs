//! Errors a person reads and can act on, in the interface language. A
//! library's, a server's or a sidecar's own error text is spliced in as it
//! came. Settings paths use the section names the frontend catalogues have.

mod capture;
mod cloud;
mod org_admin;
mod policy;
mod providers;
mod text;
mod user_error;
mod webhook;

pub use capture::*;
pub use cloud::*;
pub use org_admin::*;
pub use policy::*;
pub use providers::*;
pub use text::ErrorText;
pub use user_error::{CopilotFailure, LlmFailure, LlmServer, UserError};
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
        }
    }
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

    #[test]
    fn settings_paths_use_the_catalogues_section_names() {
        assert!(ErrorText::MicPermissionRequired.get(Locale::Nb).contains("Innstillinger → Opptak"));
        assert!(ErrorText::MicPermissionRequired.get(Locale::ZhHans).contains("“设置”→“录音”"));
        assert!(WebhookError::TurnOn.text(Locale::Nb).contains("Innstillinger → Generelt → Integrasjoner"));
    }

    #[test]
    fn localize_finds_a_user_error_and_leaves_others_alone() {
        let e = anyhow::Error::new(UserError::Blocked { source: "Northwind".into() });
        assert_eq!(e.in_english(), "Blocked by Northwind: processing stays on this Mac.");
        assert_eq!(e.to_string(), r#"Blocked { source: "Northwind" }"#);
        assert_eq!(localize(Locale::Nb, &e), blocked(Locale::Nb, "Northwind"));
        let wrapped = anyhow::Error::from(ErrorText::CopilotTooSlow).context("summary");
        assert_eq!(localize(Locale::ZhHans, &wrapped), "Copilot 响应时间过长。");
        let raw = anyhow::anyhow!("HTTP 502 from x");
        assert_eq!(localize(Locale::Nb, &raw), "HTTP 502 from x");
    }
}

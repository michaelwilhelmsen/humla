//! The language of Humla's own interface, apart from a meeting's
//! language. The user's choice wins, then a managed profile's
//! `interface_language`, then the first of the Mac's preferred languages that
//! Humla has, then English. Mirrored by `INTERFACE_LOCALES` in
//! `src/lib/locale.ts`.

use crate::{db, org_policy, AppState};
use rusqlite::Connection;
use tauri::{AppHandle, Manager};

pub mod errors;
pub mod export;
mod lists;
pub mod messages;
pub mod recovery_codes;
mod spacing;

/// The `settings` key; unset means match macOS.
pub const SETTING: &str = "interface_language";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Locale {
    En,
    Nb,
    ZhHans,
}

impl Locale {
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

/// The interface language for text the backend shows (notifications, the menu
/// bar); English before the database is open.
pub fn for_app(app: &AppHandle) -> Locale {
    match app.try_state::<AppState>() {
        Some(state) => current(&state.db.lock()),
        None => Locale::En,
    }
}

/// The interface language for a command holding `AppState`. Takes the
/// database lock, so never call it while holding that lock.
pub fn for_state(state: &AppState) -> Locale {
    current(&state.db.lock())
}

/// `text` in the interface language. Takes the database lock, so never call it
/// while holding that lock.
pub fn tr(app: &AppHandle, text: Text) -> &'static str {
    text.get(for_app(app))
}

/// Text the backend shows. Every variant names all three languages, so a
/// missing translation doesn't compile.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Text {
    StartRecording,
    StopRecording,
    OpenHumla,
    QuitHumla,
    MeetingDetected,
    TakeNotes,
    NotForThisSeries,
    StopRecordingQuestion,
    RecordingPaused,
    MacWentToSleep,
    Resume,
    MeetingEnded,
    Summarize,
    CouldntSummarize,
    CouldntStartRecording,
    CouldntStopRecording,
    CouldntResumeRecording,
    RecordingSaved,
    CouldntFollowLink,
    MenuBarNotRunning,
    RecordingStarted,
    AlreadyRecording,
    NoSecondRecording,
    StillSaving,
    StillImporting,
    NotRecording,
    NothingToStop,
    StillStarting,
    AlreadyStopped,
    AlreadySaving,
    MoveToApplications,
    AboutHumla,
    CheckForUpdates,
    Services,
    HideHumla,
    HideOthers,
    ShowAll,
    Edit,
    Undo,
    Redo,
    Cut,
    Copy,
    Paste,
    SelectAll,
    Window,
    Minimize,
    CloseWindow,
    UntitledNote,
}

impl Text {
    pub fn get(self, locale: Locale) -> &'static str {
        let [en, nb, zh] = match self {
            Text::StartRecording => ["Start recording", "Start opptak", "开始录音"],
            Text::StopRecording => ["Stop recording", "Stopp opptak", "停止录音"],
            Text::OpenHumla => ["Open Humla", "Åpne Humla", "打开 Humla"],
            Text::QuitHumla => ["Quit Humla", "Avslutt Humla", "退出 Humla"],
            Text::MeetingDetected => ["Meeting detected", "Møte oppdaget", "检测到会议"],
            Text::TakeNotes => ["Take notes", "Ta notater", "记笔记"],
            Text::NotForThisSeries => ["Not for this series", "Ikke for denne serien", "此系列不再提示"],
            Text::StopRecordingQuestion => ["Stop recording?", "Stoppe opptaket?", "停止录音？"],
            Text::RecordingPaused => ["Recording paused", "Opptaket er satt på pause", "录音已暂停"],
            Text::MacWentToSleep => ["Your Mac went to sleep", "Macen gikk i dvale", "你的 Mac 已进入睡眠"],
            Text::Resume => ["Resume", "Fortsett", "继续"],
            Text::MeetingEnded => ["Meeting ended", "Møtet er slutt", "会议已结束"],
            Text::Summarize => ["Summarize", "Oppsummer", "生成摘要"],
            Text::CouldntSummarize => ["Couldn't summarize", "Kunne ikke oppsummere", "无法生成摘要"],
            Text::CouldntStartRecording => ["Couldn't start recording", "Kunne ikke starte opptaket", "无法开始录音"],
            Text::CouldntStopRecording => ["Couldn't stop recording", "Kunne ikke stoppe opptaket", "无法停止录音"],
            Text::CouldntResumeRecording => {
                ["Couldn't resume recording", "Kunne ikke fortsette opptaket", "无法继续录音"]
            }
            Text::RecordingSaved => ["Recording saved", "Opptaket er lagret", "录音已保存"],
            Text::CouldntFollowLink => ["Couldn't follow the link", "Kunne ikke følge lenken", "无法打开该链接"],
            Text::MenuBarNotRunning => [
                "Humla's menu bar isn't running, and recording links need it.",
                "Humlas menylinje kjører ikke, og opptakslenker trenger den.",
                "Humla 的菜单栏未运行，而录音链接需要它。",
            ],
            Text::RecordingStarted => ["Recording started", "Opptaket har startet", "录音已开始"],
            Text::AlreadyRecording => ["Already recording", "Tar allerede opp", "正在录音"],
            Text::NoSecondRecording => [
                "The link didn't start a second recording.",
                "Lenken startet ikke et nytt opptak.",
                "该链接没有开始第二个录音。",
            ],
            Text::StillSaving => [
                "Humla is still saving the last recording. Try the link again once it's saved.",
                "Humla lagrer fortsatt forrige opptak. Prøv lenken igjen når det er lagret.",
                "Humla 仍在保存上一个录音。保存完成后请再试一次该链接。",
            ],
            Text::StillImporting => [
                "Humla is importing a file. Try the link again once it's done.",
                "Humla importerer en fil. Prøv lenken igjen når den er ferdig.",
                "Humla 正在导入文件。完成后请再试一次该链接。",
            ],
            Text::NotRecording => ["Not recording", "Ingen opptak pågår", "未在录音"],
            Text::NothingToStop => [
                "There's no recording for the link to stop.",
                "Det finnes ikke noe opptak lenken kan stoppe.",
                "没有可供该链接停止的录音。",
            ],
            Text::StillStarting => [
                "The recording is still starting. Try the link again in a moment.",
                "Opptaket starter fortsatt. Prøv lenken igjen om et øyeblikk.",
                "录音仍在启动。请稍后再试一次该链接。",
            ],
            Text::AlreadyStopped => ["Already stopped", "Allerede stoppet", "已停止"],
            Text::AlreadySaving => [
                "The recording is already being saved.",
                "Opptaket lagres allerede.",
                "录音已在保存中。",
            ],
            Text::AboutHumla => ["About Humla", "Om Humla", "关于 Humla"],
            Text::CheckForUpdates => ["Check for Updates…", "Se etter oppdateringer …", "检查更新…"],
            Text::Services => ["Services", "Tjenester", "服务"],
            Text::HideHumla => ["Hide Humla", "Skjul Humla", "隐藏 Humla"],
            Text::HideOthers => ["Hide Others", "Skjul andre", "隐藏其他"],
            Text::ShowAll => ["Show All", "Vis alle", "全部显示"],
            Text::Edit => ["Edit", "Rediger", "编辑"],
            Text::Undo => ["Undo", "Angre", "撤销"],
            Text::Redo => ["Redo", "Gjør om", "重做"],
            Text::Cut => ["Cut", "Klipp ut", "剪切"],
            Text::Copy => ["Copy", "Kopier", "拷贝"],
            Text::Paste => ["Paste", "Lim inn", "粘贴"],
            Text::SelectAll => ["Select All", "Marker alt", "全选"],
            Text::Window => ["Window", "Vindu", "窗口"],
            Text::Minimize => ["Minimize", "Minimer", "最小化"],
            Text::CloseWindow => ["Close Window", "Lukk vindu", "关闭窗口"],
            Text::UntitledNote => ["Untitled note", "Notat uten navn", "未命名笔记"],
            Text::MoveToApplications => [
                "Move Humla to your Applications folder and open it from there first.",
                "Flytt Humla til Programmer-mappen og åpne den derfra først.",
                "请先将 Humla 移到“应用程序”文件夹，再从那里打开。",
            ],
        };
        match locale {
            Locale::En => en,
            Locale::Nb => nb,
            Locale::ZhHans => zh,
        }
    }
}

/// The body of "Recording saved".
pub fn saved_to(locale: Locale, title: &str) -> String {
    match locale {
        Locale::En => format!("Saved to \"{title}\""),
        Locale::Nb => format!("Lagret i «{title}»"),
        Locale::ZhHans => format!("已保存到“{title}”"),
    }
}

/// The body of "Recording started" when a `humla://` link started it.
pub fn link_started(locale: Locale, title: &str) -> String {
    match locale {
        Locale::En => format!("A link started \"{title}\". Stop it from the menu bar."),
        Locale::Nb => format!("En lenke startet «{title}». Stopp det fra menylinjen."),
        Locale::ZhHans => format!("链接已开始录制“{title}”。可在菜单栏中停止。"),
    }
}

/// The offer to record a meeting on the calendar, which can have no title.
pub fn take_notes_for(locale: Locale, title: &str) -> String {
    match (locale, title) {
        (Locale::En, "") => "Take notes for your meeting?".into(),
        (Locale::Nb, "") => "Ta notater fra møtet ditt?".into(),
        (Locale::ZhHans, "") => "为你的会议记笔记？".into(),
        (Locale::En, _) => format!("Take notes for {title}?"),
        (Locale::Nb, _) => format!("Ta notater fra {title}?"),
        (Locale::ZhHans, _) => format!("为“{title}”记笔记？"),
    }
}

/// What [`take_notes_for`] says about the recording under way, into the note
/// called `title`.
pub fn saved_first(locale: Locale, title: &str) -> String {
    match locale {
        Locale::En => format!("{title} is saved first."),
        Locale::Nb => format!("{title} lagres først."),
        Locale::ZhHans => format!("会先保存“{title}”。"),
    }
}

/// A meeting still being recorded at its scheduled end.
pub fn due_to_end(locale: Locale, title: &str) -> String {
    match (locale, title) {
        (Locale::En, "") => "The meeting was due to end".into(),
        (Locale::Nb, "") => "Møtet skulle være ferdig nå".into(),
        (Locale::ZhHans, "") => "会议预定的结束时间已到".into(),
        (Locale::En, _) => format!("{title} was due to end"),
        (Locale::Nb, _) => format!("{title} skulle være ferdig nå"),
        (Locale::ZhHans, _) => format!("“{title}”预定的结束时间已到"),
    }
}

/// The Mac's preferred languages, most preferred first. Tests see none, so
/// they read English whatever the Mac running them prefers.
#[cfg(all(target_os = "macos", not(test)))]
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

#[cfg(any(not(target_os = "macos"), test))]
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
        for l in [Locale::En, Locale::Nb, Locale::ZhHans] {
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
    fn english_text_is_unchanged() {
        assert_eq!(Text::CouldntStartRecording.get(Locale::En), "Couldn't start recording");
        assert_eq!(saved_to(Locale::En, "Kickoff"), "Saved to \"Kickoff\"");
        assert_eq!(Text::StartRecording.get(Locale::Nb), "Start opptak");
    }

    #[test]
    fn a_meeting_is_offered_by_its_title_or_without_one() {
        assert_eq!(take_notes_for(Locale::En, "Weekly sync"), "Take notes for Weekly sync?");
        assert_eq!(take_notes_for(Locale::En, ""), "Take notes for your meeting?");
        assert_eq!(due_to_end(Locale::En, "Weekly sync"), "Weekly sync was due to end");
        assert_eq!(due_to_end(Locale::En, ""), "The meeting was due to end");
        for locale in [Locale::En, Locale::Nb, Locale::ZhHans] {
            for sentence in [take_notes_for, saved_first, due_to_end] {
                assert!(sentence(locale, "Weekly sync").contains("Weekly sync"));
            }
        }
    }

    #[test]
    fn english_when_nothing_matches() {
        assert_eq!(resolve(None, None, &prefs(&["sv-SE", "de-DE"])), Locale::En);
        assert_eq!(resolve(None, None, &[]), Locale::En);
    }
}

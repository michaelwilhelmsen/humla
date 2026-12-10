use crate::interface_language::Locale;
use super::lists::list;
use super::spacing::zh;

/// The microphone came back after the input device changed, on `device` when
/// the sidecar named it.
pub fn mic_resumed(locale: Locale, device: Option<&str>) -> String {
    match (locale, device) {
        (Locale::En, None) => "Audio input device changed; microphone capture resumed.".into(),
        (Locale::En, Some(d)) => format!("Audio input device changed; microphone capture resumed on {d}."),
        (Locale::Nb, None) => "Lydinngangen ble byttet; mikrofonopptaket fortsetter.".into(),
        (Locale::Nb, Some(d)) => format!("Lydinngangen ble byttet; mikrofonopptaket fortsetter på {d}."),
        (Locale::ZhHans, None) => "音频输入设备已更改，麦克风录音已恢复。".into(),
        (Locale::ZhHans, Some(d)) => format!("音频输入设备已更改，麦克风录音已在{}上恢复。", zh(d)),
    }
}

/// The custom endpoint's model listing answered.
pub fn lists_models(locale: Locale, n: usize) -> String {
    match locale {
        Locale::En => format!("Lists {n} models."),
        Locale::Nb => format!("Viser {n} modeller."),
        Locale::ZhHans => format!("列出了 {n} 个模型。"),
    }
}

/// The custom endpoint answered a test completion.
pub fn model_answered(locale: Locale, model: &str) -> String {
    match locale {
        Locale::En => format!("{model} answered."),
        Locale::Nb => format!("{model} svarte."),
        Locale::ZhHans => format!("{}已回复。", zh(model).trim_start()),
    }
}

/// Two or more named speakers turned out to be one voice; `kept` is the name
/// kept and `merged` the others.
pub fn speakers_merged(locale: Locale, kept: &str, merged: &[&str]) -> String {
    let quote = |l: Locale, name: &str| match l {
        Locale::En => format!("\"{name}\""),
        Locale::Nb => format!("«{name}»"),
        Locale::ZhHans => format!("“{name}”"),
    };
    let names = |l: Locale| {
        let all: Vec<String> = std::iter::once(kept).chain(merged.iter().copied()).map(|n| quote(l, n)).collect();
        match l {
            Locale::En => list(&all, ", ", " and "),
            Locale::Nb => list(&all, ", ", " og "),
            Locale::ZhHans => list(&all, "、", "和"),
        }
    };
    match locale {
        Locale::En => format!(
            "{} were the same voice, so {} was kept (more speech time). Rename the speaker to adjust.",
            names(locale),
            quote(locale, kept)
        ),
        Locale::Nb => format!(
            "{} var samme stemme, så {} ble beholdt (mest taletid). Gi taleren nytt navn for å endre det.",
            names(locale),
            quote(locale, kept)
        ),
        Locale::ZhHans => format!(
            "{}是同一个声音，因此保留了{}（发言时间更长）。如需调整，请重命名说话人。",
            names(locale),
            quote(locale, kept)
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merged_speakers_name_every_voice() {
        assert_eq!(
            speakers_merged(Locale::En, "Hege", &["Kari"]),
            "\"Hege\" and \"Kari\" were the same voice, so \"Hege\" was kept (more speech time). Rename the speaker to adjust."
        );
        assert_eq!(
            speakers_merged(Locale::Nb, "Hege", &["Kari", "Ola"]),
            "«Hege», «Kari» og «Ola» var samme stemme, så «Hege» ble beholdt (mest taletid). Gi taleren nytt navn for å endre det."
        );
    }
}

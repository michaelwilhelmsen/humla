use crate::interface_language::Locale;

/// The export's own headings and placeholders.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ExportLabels {
    pub summary: &'static str,
    pub transcript: &'static str,
    pub notes: &'static str,
    pub untitled: &'static str,
    pub empty: &'static str,
}

pub fn export_labels(locale: Locale) -> ExportLabels {
    match locale {
        Locale::En => ExportLabels {
            summary: "Summary",
            transcript: "Transcript",
            notes: "Notes",
            untitled: super::Text::UntitledNote.get(locale),
            empty: "(empty)",
        },
        Locale::Nb => ExportLabels {
            summary: "Sammendrag",
            transcript: "Transkripsjon",
            notes: "Notater",
            untitled: super::Text::UntitledNote.get(locale),
            empty: "(tomt)",
        },
        Locale::ZhHans => ExportLabels {
            summary: "摘要",
            transcript: "转录",
            notes: "笔记",
            untitled: super::Text::UntitledNote.get(locale),
            empty: "（空）",
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn export_labels_in_each_language() {
        assert_eq!(export_labels(Locale::Nb).transcript, "Transkripsjon");
        assert_eq!(export_labels(Locale::ZhHans).summary, "摘要");
        assert_eq!(export_labels(Locale::En).untitled, "Untitled note");
    }
}

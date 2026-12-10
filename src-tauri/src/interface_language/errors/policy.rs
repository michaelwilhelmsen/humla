use crate::interface_language::Locale;
use crate::interface_language::spacing::{zh, zh_lead};

/// An organisation policy's source as a sentence reads it: the two fixed
/// sources are Humla's own words, an organisation's name stays as it is.
pub fn source_name(locale: Locale, source: &str) -> String {
    if source == crate::org_policy::UNKNOWN_SOURCE {
        return match locale {
            Locale::En => "your organisation",
            Locale::Nb => "organisasjonen din",
            Locale::ZhHans => "你的组织",
        }
        .to_string();
    }
    if source == crate::org_policy::MANAGED_SOURCE {
        return match locale {
            Locale::En => crate::org_policy::MANAGED_SOURCE,
            Locale::Nb => "konfigurasjonen på denne Macen",
            Locale::ZhHans => "这台 Mac 的配置",
        }
        .to_string();
    }
    source.to_string()
}

/// A number of days, as a retention period reads.
pub fn days(locale: Locale, n: u32) -> String {
    match (locale, n) {
        (Locale::En, 1) => "1 day".into(),
        (Locale::En, n) => format!("{n} days"),
        (Locale::Nb, 1) => "1 dag".into(),
        (Locale::Nb, n) => format!("{n} dager"),
        (Locale::ZhHans, n) => format!("{n} 天"),
    }
}

/// An organisation policy keeps a note's content on this Mac.
pub fn blocked(locale: Locale, source: &str) -> String {
    let source = source_name(locale, source);
    match locale {
        Locale::En => format!("Blocked by {source}: processing stays on this Mac."),
        Locale::Nb => format!("Blokkert av {source}: behandlingen skjer bare på denne Macen."),
        Locale::ZhHans => format!("已被{}阻止：处理仅在这台 Mac 上进行。", zh(&source)),
    }
}

pub fn past_retention(locale: Locale, source: &str) -> String {
    let source = source_name(locale, source);
    match locale {
        Locale::En => format!("This note is past {source}'s retention and will be deleted."),
        Locale::Nb => format!("Dette notatet er eldre enn lagringstiden til {source} og blir slettet."),
        Locale::ZhHans => format!("此笔记已超过{}的保留期限，将被删除。", zh(&source)),
    }
}

pub fn move_out_blocked(locale: Locale, source: &str) -> String {
    let source = source_name(locale, source);
    match locale {
        Locale::En => format!("Blocked by {source}: its notes can't move out of its departments."),
        Locale::Nb => format!("Blokkert av {source}: notatene kan ikke flyttes ut av avdelingene."),
        Locale::ZhHans => format!("已被{}阻止：其笔记不能移出其部门。", zh(&source)),
    }
}

/// `to` is the workspace's name, or `None` when it has none to show.
pub fn too_old_to_move(locale: Locale, days_kept: u32, to: Option<&str>) -> String {
    let period = days(locale, days_kept);
    match locale {
        Locale::En => format!("Notes older than {period} can't be moved to {}.", to.unwrap_or("this workspace")),
        Locale::Nb => format!("Notater eldre enn {period} kan ikke flyttes til {}.", to.unwrap_or("dette arbeidsområdet")),
        Locale::ZhHans => format!("超过 {period}的笔记不能移到{}。", to.map(zh_lead).unwrap_or_else(|| "此工作区".into())),
    }
}

pub fn redate_later_blocked(locale: Locale, source: &str) -> String {
    let source = source_name(locale, source);
    match locale {
        Locale::En => format!("Blocked by {source}: a note can't be dated later."),
        Locale::Nb => format!("Blokkert av {source}: et notat kan ikke få en senere dato."),
        Locale::ZhHans => format!("已被{}阻止：笔记的日期不能改晚。", zh(&source)),
    }
}

pub fn redate_past_retention(locale: Locale, source: &str, days_kept: u32) -> String {
    let source = source_name(locale, source);
    let period = days(locale, days_kept);
    match locale {
        Locale::En => format!("Blocked by {source}: notes are deleted after {period}."),
        Locale::Nb => format!("Blokkert av {source}: notater slettes etter {period}."),
        Locale::ZhHans => format!("已被{}阻止：笔记会在 {period}后删除。", zh(&source)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn policy_sources_are_named_in_the_interface_language() {
        assert_eq!(blocked(Locale::En, crate::org_policy::UNKNOWN_SOURCE), "Blocked by your organisation: processing stays on this Mac.");
        assert_eq!(blocked(Locale::Nb, "Northwind"), "Blokkert av Northwind: behandlingen skjer bare på denne Macen.");
        assert_eq!(blocked(Locale::ZhHans, "Northwind"), "已被 Northwind 阻止：处理仅在这台 Mac 上进行。");
        assert_eq!(blocked(Locale::ZhHans, crate::org_policy::UNKNOWN_SOURCE), "已被你的组织阻止：处理仅在这台 Mac 上进行。");
        assert_eq!(
            redate_past_retention(Locale::Nb, "Northwind", 30),
            "Blokkert av Northwind: notater slettes etter 30 dager."
        );
        assert_eq!(too_old_to_move(Locale::ZhHans, 1, None), "超过 1 天的笔记不能移到此工作区。");
    }
}

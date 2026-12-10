use crate::interface_language::Locale;
use crate::interface_language::spacing::{zh, zh_lead};

pub fn org_vocabulary_limit(locale: Locale, limit: usize) -> String {
    match locale {
        Locale::En => format!("An organisation can have at most {limit} terms."),
        Locale::Nb => format!("En organisasjon kan ha høyst {limit} ord."),
        Locale::ZhHans => format!("一个组织最多可以有 {limit} 个术语。"),
    }
}

pub fn not_your_department(locale: Locale, workspace: &str) -> String {
    match locale {
        Locale::En => format!("You can only choose departments you're in ({workspace} isn't one)."),
        Locale::Nb => format!("Du kan bare velge avdelinger du er med i ({workspace} er ikke en av dem)."),
        Locale::ZhHans => format!("你只能选择自己所在的部门（{workspace} 不是）。"),
    }
}

pub fn template_name_too_long(locale: Locale, max: usize) -> String {
    match locale {
        Locale::En => format!("A template name can be at most {max} characters."),
        Locale::Nb => format!("Et malnavn kan være høyst {max} tegn."),
        Locale::ZhHans => format!("模板名称最多 {max} 个字符。"),
    }
}

pub fn org_requires_two_factor(locale: Locale, org: &str) -> String {
    match locale {
        Locale::En => format!("{org} requires two-factor authentication. Set it up in Settings → Account."),
        Locale::Nb => format!("{org} krever tofaktorautentisering. Sett det opp i Innstillinger → Konto."),
        Locale::ZhHans => format!("{}要求启用双重验证。请在“设置”→“账户”中设置。", zh(org).trim_start()),
    }
}

pub fn org_rejected_change(locale: Locale, org: &str) -> String {
    match locale {
        Locale::En => format!("{org} didn't accept the change. Check the name and try again."),
        Locale::Nb => format!("{org} godtok ikke endringen. Sjekk navnet og prøv igjen."),
        Locale::ZhHans => format!("{}未接受此更改。请检查名称后重试。", zh(org).trim_start()),
    }
}

/// An organisation the admin views aren't sure of the name of, at the start of a sentence.
pub fn your_organisation(locale: Locale) -> &'static str {
    match locale {
        Locale::En => "Your organisation",
        Locale::Nb => "Organisasjonen din",
        Locale::ZhHans => "你的组织",
    }
}

pub fn only_admins_change(locale: Locale, org: &str) -> String {
    match locale {
        Locale::En => format!("Only {org}'s admins can change this."),
        Locale::Nb => format!("Bare administratorene i {org} kan endre dette."),
        Locale::ZhHans => format!("只有{}的管理员才能更改此项。", zh(org)),
    }
}

pub fn couldnt_save_to(locale: Locale, org: &str, status: u16) -> String {
    match locale {
        Locale::En => format!("Couldn't save to {org} ({status}). Try again."),
        Locale::Nb => format!("Kunne ikke lagre til {org} ({status}). Prøv igjen."),
        Locale::ZhHans => format!("无法保存到{}（{status}）。请重试。", zh_lead(org)),
    }
}

pub fn template_gone_or_not_admin(locale: Locale, org: &str) -> String {
    match locale {
        Locale::En => format!("This template is no longer on the server, or you're no longer an admin of {org}."),
        Locale::Nb => format!("Denne malen finnes ikke lenger på serveren, eller du er ikke lenger administrator i {org}."),
        Locale::ZhHans => format!("此模板已不在服务器上，或你已不再是{}的管理员。", zh(org)),
    }
}

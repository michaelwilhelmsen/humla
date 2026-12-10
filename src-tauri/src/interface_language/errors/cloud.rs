use crate::interface_language::Locale;
use crate::interface_language::spacing::zh;
use super::*;
use crate::interface_language::lists::names;

pub fn server_is_set_by(locale: Locale, source: &str) -> String {
    let source = source_name(locale, source);
    match locale {
        Locale::En => format!("The server is set by {source}."),
        Locale::Nb => format!("Serveren er bestemt av {source}."),
        Locale::ZhHans => format!("服务器由{}设定。", zh(&source)),
    }
}

pub fn too_many_wrong_codes(locale: Locale, minutes: u64) -> String {
    match (locale, minutes) {
        (Locale::En, 1) => "Too many wrong codes. Try again in 1 minute.".into(),
        (Locale::En, m) => format!("Too many wrong codes. Try again in {m} minutes."),
        (Locale::Nb, 1) => "For mange feil koder. Prøv igjen om 1 minutt.".into(),
        (Locale::Nb, m) => format!("For mange feil koder. Prøv igjen om {m} minutter."),
        (Locale::ZhHans, m) => format!("错误代码次数过多。请 {m} 分钟后再试。"),
    }
}

/// Workspaces that stand in the way of turning two-factor authentication off.
pub fn workspaces_require_two_factor(locale: Locale, names_in_order: &[String]) -> String {
    let all = names(locale, names_in_order);
    match (locale, names_in_order.len()) {
        (Locale::En, 1) => format!("{all} requires two-factor authentication. Leave it before turning it off."),
        (Locale::En, _) => format!("{all} require two-factor authentication. Leave them before turning it off."),
        (Locale::Nb, 1) => format!("{all} krever tofaktorautentisering. Forlat det før du slår det av."),
        (Locale::Nb, _) => format!("{all} krever tofaktorautentisering. Forlat dem før du slår det av."),
        (Locale::ZhHans, _) => format!("{}要求开启双重验证。请先退出再关闭双重验证。", zh(&all).trim_start()),
    }
}

pub fn something_went_wrong(locale: Locale, status: u16) -> String {
    match locale {
        Locale::En => format!("Something went wrong ({status}). Try again."),
        Locale::Nb => format!("Noe gikk galt ({status}). Prøv igjen."),
        Locale::ZhHans => format!("出现问题（{status}）。请重试。"),
    }
}

pub fn server_unreachable_because(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Couldn't reach the server ({e})."),
        Locale::Nb => format!("Fikk ikke kontakt med serveren ({e})."),
        Locale::ZhHans => format!("无法连接到服务器（{e}）。"),
    }
}

pub fn login_failed(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Sign-in failed — check the server URL, email and password ({e})."),
        Locale::Nb => format!("Innloggingen mislyktes – sjekk server-URL-en, e-posten og passordet ({e})."),
        Locale::ZhHans => format!("登录失败，请检查服务器 URL、电子邮件和密码（{e}）。"),
    }
}

pub fn recovery_codes_not_saved(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Couldn't save the recovery codes: {e}"),
        Locale::Nb => format!("Kunne ikke lagre gjenopprettingskodene: {e}"),
        Locale::ZhHans => format!("无法保存恢复代码：{e}"),
    }
}

pub fn no_account_for(locale: Locale, email: &str) -> String {
    match locale {
        Locale::En => format!("No Humla account found for {email}. Ask them to sign up first."),
        Locale::Nb => format!("Fant ingen Humla-konto for {email}. Be dem registrere seg først."),
        Locale::ZhHans => format!("找不到{}的 Humla 账户。请让对方先注册。", zh(email)),
    }
}

pub fn team_chat_unreachable(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Couldn't reach Team chat: {e}"),
        Locale::Nb => format!("Fikk ikke kontakt med teamchatten: {e}"),
        Locale::ZhHans => format!("无法连接到团队聊天：{e}"),
    }
}

/// Team chat's answer broke off mid-stream; `e` is the network's own words.
pub fn team_chat_stream_failed(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Team chat's answer broke off: {e}"),
        Locale::Nb => format!("Svaret fra teamchatten ble brutt: {e}"),
        Locale::ZhHans => format!("团队聊天的回复中断了：{e}"),
    }
}

/// The server turned down a request to resend the verification email.
pub fn verification_not_resent(locale: Locale, status: &str, body: &str) -> String {
    match locale {
        Locale::En => format!("Couldn't resend the verification email ({status}): {body}"),
        Locale::Nb => format!("Kunne ikke sende bekreftelses-e-posten på nytt ({status}): {body}"),
        Locale::ZhHans => format!("无法重新发送验证邮件（{status}）：{body}"),
    }
}

/// The server turned down a request for a password-reset link.
pub fn password_reset_not_requested(locale: Locale, status: &str, body: &str) -> String {
    match locale {
        Locale::En => format!("Couldn't request a password reset ({status}): {body}"),
        Locale::Nb => format!("Kunne ikke be om tilbakestilling av passordet ({status}): {body}"),
        Locale::ZhHans => format!("无法申请重置密码（{status}）：{body}"),
    }
}

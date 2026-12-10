use crate::interface_language::Locale;
use crate::interface_language::spacing::zh;
use super::*;

/// Why a webhook couldn't be saved or sent.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum WebhookError {
    Text(ErrorText),
    Unreadable,
    AddUrl,
    TurnOn,
    HeaderValueMissing(String),
    TooLarge(usize),
    Status(u16, WebhookHint),
    Blocked(String),
    /// Another component's own words, such as the Keychain's.
    Other(String),
}

impl WebhookError {
    /// Whether the fix is in Settings, as the text says.
    pub fn fixed_in_settings(&self) -> bool {
        match self {
            WebhookError::Text(text) => text.fixed_in_settings(),
            WebhookError::Unreadable | WebhookError::AddUrl | WebhookError::TurnOn => true,
            WebhookError::Status(_, hint) => matches!(hint, WebhookHint::Redirect | WebhookHint::Authentication),
            WebhookError::HeaderValueMissing(_)
            | WebhookError::TooLarge(_)
            | WebhookError::Blocked(_)
            | WebhookError::Other(_) => false,
        }
    }

    pub fn text(&self, locale: Locale) -> String {
        match self {
            WebhookError::Text(t) => t.get(locale).to_string(),
            WebhookError::Unreadable => webhook_unreadable(locale),
            WebhookError::AddUrl => webhook_add_url(locale),
            WebhookError::TurnOn => webhook_turn_on(locale),
            WebhookError::HeaderValueMissing(name) => webhook_header_value_missing(locale, name),
            WebhookError::TooLarge(bytes) => webhook_too_large(locale, *bytes),
            WebhookError::Status(status, hint) => webhook_status(locale, *status, *hint),
            WebhookError::Blocked(source) => blocked(locale, source),
            WebhookError::Other(message) => message.clone(),
        }
    }
}

impl Shown for WebhookError {
    fn text(&self, locale: Locale) -> String {
        WebhookError::text(self, locale)
    }
    fn fixed_in_settings(&self) -> bool {
        WebhookError::fixed_in_settings(self)
    }
}

impl From<ErrorText> for WebhookError {
    fn from(text: ErrorText) -> Self {
        WebhookError::Text(text)
    }
}

impl From<String> for WebhookError {
    fn from(message: String) -> Self {
        WebhookError::Other(message)
    }
}

fn webhook_unreadable(locale: Locale) -> String {
    let at = SettingsPath::Integrations.get(locale);
    match locale {
        Locale::En => format!("The saved webhook couldn't be read. Save it again in {at}."),
        Locale::Nb => format!("Den lagrede webhooken kunne ikke leses. Lagre den på nytt i {at}."),
        Locale::ZhHans => format!("无法读取已保存的 Webhook。请在{at}中重新保存。"),
    }
}

fn webhook_add_url(locale: Locale) -> String {
    let at = SettingsPath::Integrations.get(locale);
    match locale {
        Locale::En => format!("Add a webhook URL in {at} first."),
        Locale::Nb => format!("Legg først inn en webhook-URL i {at}."),
        Locale::ZhHans => format!("请先在{at}中添加 Webhook URL。"),
    }
}

fn webhook_turn_on(locale: Locale) -> String {
    let at = SettingsPath::Integrations.get(locale);
    match locale {
        Locale::En => format!("Turn on the webhook in {at} first."),
        Locale::Nb => format!("Slå først på webhooken i {at}."),
        Locale::ZhHans => format!("请先在{at}中开启 Webhook。"),
    }
}

fn webhook_header_value_missing(locale: Locale, name: &str) -> String {
    match locale {
        Locale::En => format!("Enter a value for the {name} header."),
        Locale::Nb => format!("Skriv inn en verdi for headeren {name}."),
        Locale::ZhHans => format!("请为{}标头输入值。", zh(name)),
    }
}

fn webhook_too_large(locale: Locale, bytes: usize) -> String {
    match locale {
        Locale::En => format!(
            "The webhook returned HTTP 413: the note ({bytes} bytes of JSON) is larger than the receiver accepts. Raise its request body limit."
        ),
        Locale::Nb => format!(
            "Webhooken svarte HTTP 413: notatet ({bytes} byte JSON) er større enn mottakeren godtar. Øk grensen for størrelsen på forespørsler der."
        ),
        Locale::ZhHans => format!("Webhook 返回 HTTP 413：笔记（{bytes} 字节的 JSON）超出了接收方的上限。请提高其请求体大小限制。"),
    }
}

/// What to check after a webhook answered `status`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WebhookHint {
    Redirect,
    Authentication,
    Logs,
}

fn webhook_status(locale: Locale, status: u16, hint: WebhookHint) -> String {
    let hint = match (hint, locale) {
        (WebhookHint::Redirect, Locale::En) => "Redirects aren't followed, so use the final URL in Settings.",
        (WebhookHint::Redirect, Locale::Nb) => "Videresendinger følges ikke, så bruk den endelige URL-en i Innstillinger.",
        (WebhookHint::Redirect, Locale::ZhHans) => "不会跟随重定向，请在设置中使用最终 URL。",
        (WebhookHint::Authentication, Locale::En) => "Check its authentication headers in Settings.",
        (WebhookHint::Authentication, Locale::Nb) => "Sjekk autentiseringsheaderne i Innstillinger.",
        (WebhookHint::Authentication, Locale::ZhHans) => "请在设置中检查其身份验证标头。",
        (WebhookHint::Logs, Locale::En) => "Check the receiver's logs.",
        (WebhookHint::Logs, Locale::Nb) => "Sjekk loggene til mottakeren.",
        (WebhookHint::Logs, Locale::ZhHans) => "请检查接收方的日志。",
    };
    match locale {
        Locale::En => format!("The webhook returned HTTP {status}. {hint}"),
        Locale::Nb => format!("Webhooken svarte HTTP {status}. {hint}"),
        Locale::ZhHans => format!("Webhook 返回 HTTP {status}。{hint}"),
    }
}

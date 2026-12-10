use super::{api_key_not_set, blocked, unknown_provider, ErrorText, SettingsPath};
use crate::interface_language::spacing::{zh, zh_lead};
use crate::interface_language::Locale;
use std::fmt;

/// Which model server an LLM error is about.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LlmServer {
    OpenAi,
    Anthropic,
    /// A local OpenAI-compatible server.
    Local,
    /// Ollama's native API.
    Ollama,
    Custom,
    Embeddings,
}

/// How a model server failed to answer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LlmFailure {
    Timeout { secs: Option<u64> },
    Unreachable,
    Network { cause: String },
}

/// An error raised below the command boundary that a person reads. It has
/// no wording of its own: [`UserError::text`] renders it in a language, and
/// [`super::localize`] finds it in an `anyhow` chain.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UserError {
    Text(ErrorText),
    /// An organisation policy keeps the note's content on this Mac.
    Blocked { source: String },
    Llm { server: LlmServer, url: String, failure: LlmFailure },
    /// A non-2xx answer from the custom endpoint; `hint` says what to check.
    /// `from` (a URL or a service's name) answered with an error status;
    /// `body` is its own words.
    HttpStatus { status: u16, from: String, hint: Option<ErrorText>, body: String },
    AnthropicServerError { status: u16, detail: String },
    AnthropicDropped { chars: usize, cause: String },
    ApiKeyNotSet { provider: &'static str, path: SettingsPath },
    Copilot { failure: CopilotFailure, cause: String },
    /// The Copilot CLI didn't start. `wrong_protocol` when it speaks another
    /// protocol than the SDK, which downloading `version` fixes.
    CopilotCliStart { cause: String, version: &'static str, wrong_protocol: bool },
    GitHub(GitHubProblem),
    UnknownProvider { provider: String, path: SettingsPath },
}

/// GitHub gave no answer worth acting on while signing in to Copilot.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum GitHubProblem {
    /// The request didn't get through; the HTTP client's own words.
    Network(String),
    Status(u16),
    Unreadable,
    NoAccountName,
}

/// Where a Copilot session broke.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CopilotFailure {
    Start,
    Refused,
    Stopped,
    ToolCall,
    ToolResult,
}

impl From<ErrorText> for UserError {
    fn from(text: ErrorText) -> Self {
        UserError::Text(text)
    }
}

impl UserError {
    /// Whether the fix is in Settings, as the text says.
    pub fn fixed_in_settings(&self) -> bool {
        match self {
            UserError::Text(text) => text.fixed_in_settings(),
            UserError::Llm { server: LlmServer::Custom, failure: LlmFailure::Unreachable, .. } => true,
            UserError::HttpStatus { hint, .. } => hint.is_some_and(ErrorText::fixed_in_settings),
            UserError::ApiKeyNotSet { .. } | UserError::UnknownProvider { .. } | UserError::CopilotCliStart { .. } => true,
            UserError::Blocked { .. }
            | UserError::Llm { .. }
            | UserError::AnthropicServerError { .. }
            | UserError::AnthropicDropped { .. }
            | UserError::Copilot { .. }
            | UserError::GitHub(_) => false,
        }
    }

    pub fn text(&self, locale: Locale) -> String {
        use Locale::{En, Nb, ZhHans as Zh};
        match self {
            UserError::Text(t) => t.get(locale).to_string(),
            UserError::Blocked { source } => blocked(locale, source),
            UserError::Llm { server, url, failure } => server.failure(url, failure, locale),
            UserError::HttpStatus { status, from, hint, body } => {
                let mut out = match locale {
                    En => format!("{from} answered HTTP {status}."),
                    Nb => format!("{from} svarte med HTTP {status}."),
                    Zh => format!("{}返回了 HTTP {status}。", zh(from).trim_start()),
                };
                for extra in [hint.map(|h| h.get(locale)), Some(body.as_str())].into_iter().flatten() {
                    if !extra.is_empty() {
                        out = join(locale, out, extra);
                    }
                }
                out
            }
            UserError::AnthropicServerError { status, detail } => match locale {
                En => format!("Anthropic server error (HTTP {status}): {detail}"),
                Nb => format!("Serverfeil hos Anthropic (HTTP {status}): {detail}"),
                Zh => format!("Anthropic 服务器错误（HTTP {status}）：{detail}"),
            },
            UserError::Copilot { failure, cause } => {
                let what = match (failure, locale) {
                    (CopilotFailure::Start, En) => "Copilot couldn't start a session.",
                    (CopilotFailure::Start, Nb) => "Copilot fikk ikke startet en økt.",
                    (CopilotFailure::Start, Zh) => "Copilot 无法启动会话。",
                    (CopilotFailure::Refused, En) => "Copilot refused the message.",
                    (CopilotFailure::Refused, Nb) => "Copilot avviste meldingen.",
                    (CopilotFailure::Refused, Zh) => "Copilot 拒绝了这条消息。",
                    (CopilotFailure::Stopped, En) => "Copilot stopped answering.",
                    (CopilotFailure::Stopped, Nb) => "Copilot sluttet å svare.",
                    (CopilotFailure::Stopped, Zh) => "Copilot 停止了回复。",
                    (CopilotFailure::ToolCall, En) => "Copilot sent a tool result it never asked for.",
                    (CopilotFailure::ToolCall, Nb) => "Copilot fikk et verktøyresultat den aldri ba om.",
                    (CopilotFailure::ToolCall, Zh) => "Copilot 收到了它从未请求的工具结果。",
                    (CopilotFailure::ToolResult, En) => "Copilot didn't take the tool result.",
                    (CopilotFailure::ToolResult, Nb) => "Copilot tok ikke imot verktøyresultatet.",
                    (CopilotFailure::ToolResult, Zh) => "Copilot 没有接收工具结果。",
                };
                if cause.is_empty() { what.to_string() } else { join(locale, what.to_string(), cause) }
            }
            UserError::CopilotCliStart { cause, version, .. } => {
                let advice = match locale {
                    En => format!("If it's older or newer than version {version}, download the one Humla supports in Settings."),
                    Nb => format!("Hvis den er eldre eller nyere enn versjon {version}, last ned den Humla støtter i Innstillinger."),
                    Zh => format!("如果它的版本早于或晚于 {version}，请在设置中下载 Humla 支持的版本。"),
                };
                let first = copilot_cli_didnt_start(locale, cause);
                let first = match locale {
                    Zh => format!("{first}。"),
                    _ if first.ends_with('.') => first,
                    _ => format!("{first}."),
                };
                join(locale, first, &advice)
            }
            UserError::GitHub(problem) => match problem {
                GitHubProblem::Network(e) => match locale {
                    En => format!("Couldn't reach GitHub: {e}"),
                    Nb => format!("Fikk ikke kontakt med GitHub: {e}"),
                    Zh => format!("无法连接 GitHub：{e}"),
                },
                GitHubProblem::Status(status) => match locale {
                    En => format!("GitHub answered HTTP {status}."),
                    Nb => format!("GitHub svarte med HTTP {status}."),
                    Zh => format!("GitHub 返回了 HTTP {status}。"),
                },
                GitHubProblem::Unreadable => ErrorText::GitHubAnswerUnreadable.get(locale).to_string(),
                GitHubProblem::NoAccountName => ErrorText::GitHubNoAccountName.get(locale).to_string(),
            },
            UserError::ApiKeyNotSet { provider, path } => api_key_not_set(locale, provider, *path),
            UserError::UnknownProvider { provider, path } => unknown_provider(locale, provider, *path),
            UserError::AnthropicDropped { chars, cause } => match locale {
                En => format!("Connection to Anthropic dropped mid-response after {chars} chars: {cause}"),
                Nb => format!("Forbindelsen til Anthropic ble brutt midt i svaret etter {chars} tegn: {cause}"),
                Zh => format!("与 Anthropic 的连接在响应 {chars} 个字符后中断：{cause}"),
            },
        }
    }
}

impl LlmServer {
    fn failure(self, url: &str, failure: &LlmFailure, locale: Locale) -> String {
        use Locale::{En, Nb, ZhHans as Zh};
        let embeddings = self == LlmServer::Embeddings;
        let first = match (failure, locale) {
            (LlmFailure::Timeout { secs }, _) => match (locale, secs, embeddings) {
                (En, Some(s), false) => format!("Timed out after {s}s waiting for {url}."),
                (En, None, false) => format!("Timed out waiting for {url}."),
                (En, Some(s), true) => format!("Timed out after {s}s waiting for embeddings from {url}."),
                (En, None, true) => format!("Timed out waiting for embeddings from {url}."),
                (Nb, Some(s), false) => format!("Fikk ikke svar fra {url} innen {s} s."),
                (Nb, None, false) => format!("Fikk ikke svar fra {url} i tide."),
                (Nb, Some(s), true) => format!("Fikk ikke embeddinger fra {url} innen {s} s."),
                (Nb, None, true) => format!("Fikk ikke embeddinger fra {url} i tide."),
                (Zh, Some(s), false) => format!("等待{}{s} 秒后超时。", zh(url)),
                (Zh, None, false) => format!("等待{}超时。", zh(url)),
                (Zh, Some(s), true) => format!("等待{}返回嵌入，{s} 秒后超时。", zh(url)),
                (Zh, None, true) => format!("等待{}返回嵌入超时。", zh(url)),
            },
            (LlmFailure::Unreachable, En) if embeddings => format!("Couldn't reach {url} for embeddings."),
            (LlmFailure::Unreachable, Nb) if embeddings => format!("Fikk ikke kontakt med {url} for embeddinger."),
            (LlmFailure::Unreachable, Zh) if embeddings => format!("无法连接到{}获取嵌入。", zh(url)),
            (LlmFailure::Unreachable, En) => format!("Couldn't reach {url}."),
            (LlmFailure::Unreachable, Nb) => format!("Fikk ikke kontakt med {url}."),
            (LlmFailure::Unreachable, Zh) => format!("无法连接到{}。", zh_lead(url)),
            (LlmFailure::Network { cause }, _) => {
                let what = match self {
                    LlmServer::OpenAi => "OpenAI",
                    LlmServer::Anthropic => "Anthropic",
                    _ => url,
                };
                match locale {
                    En => format!("Network error talking to {what}: {cause}."),
                    Nb => format!("Nettverksfeil mot {what}: {cause}."),
                    Zh => format!("与{}通信时出现网络错误：{cause}。", zh(what)),
                }
            }
        };
        join(locale, first, self.hint(failure, locale))
    }

    /// What to try next, by server, failure and language.
    fn hint(self, failure: &LlmFailure, locale: Locale) -> &'static str {
        use LlmServer as S;
        use Locale::{En, Nb, ZhHans as Zh};
        enum Kind {
            Timeout,
            Unreachable,
            Network,
        }
        let kind = match failure {
            LlmFailure::Timeout { .. } => Kind::Timeout,
            LlmFailure::Unreachable => Kind::Unreachable,
            LlmFailure::Network { .. } => Kind::Network,
        };
        match (self, kind, locale) {
            (S::OpenAi, Kind::Timeout, En) => "OpenAI's response was unusually slow — try again, or switch the summary provider to Local.",
            (S::OpenAi, Kind::Timeout, Nb) => "OpenAI svarte uvanlig tregt – prøv igjen, eller bytt leverandør for sammendrag til Lokal.",
            (S::OpenAi, Kind::Timeout, Zh) => "OpenAI 的响应异常缓慢，请重试，或将摘要服务提供商切换为本地。",
            (S::Local, Kind::Timeout, En) => "The local model may be stuck — restart your local-LLM server (e.g. `pkill ollama && ollama serve`).",
            (S::Local, Kind::Timeout, Nb) => "Den lokale modellen kan ha hengt seg opp – start den lokale LLM-serveren på nytt (f.eks. `pkill ollama && ollama serve`).",
            (S::Local, Kind::Timeout, Zh) => "本地模型可能卡住了，请重启本地 LLM 服务器（例如 `pkill ollama && ollama serve`）。",
            (S::Ollama, Kind::Timeout, En) => "Restart Ollama and try again.",
            (S::Ollama, Kind::Timeout, Nb) => "Start Ollama på nytt og prøv igjen.",
            (S::Ollama, Kind::Timeout, Zh) => "请重启 Ollama 后重试。",
            (S::Custom, Kind::Timeout, En) => "Try again, or pick a faster model.",
            (S::Custom, Kind::Timeout, Nb) => "Prøv igjen, eller velg en raskere modell.",
            (S::Custom, Kind::Timeout, Zh) => "请重试，或选择更快的模型。",
            (S::Anthropic, Kind::Timeout, En) => "Try again.",
            (S::Anthropic, Kind::Timeout, Nb) => "Prøv igjen.",
            (S::Anthropic, Kind::Timeout, Zh) => "请重试。",
            (S::OpenAi | S::Anthropic, Kind::Unreachable, En) => "Check your internet connection and try again.",
            (S::OpenAi | S::Anthropic, Kind::Unreachable, Nb) => "Sjekk internettilkoblingen og prøv igjen.",
            (S::OpenAi | S::Anthropic, Kind::Unreachable, Zh) => "请检查网络连接后重试。",
            (S::Local, Kind::Unreachable, En) => "Is your local-LLM server running? (ollama serve, etc.)",
            (S::Local, Kind::Unreachable, Nb) => "Kjører den lokale LLM-serveren? (ollama serve e.l.)",
            (S::Local, Kind::Unreachable, Zh) => "本地 LLM 服务器是否正在运行？（ollama serve 等）",
            (S::Ollama, Kind::Unreachable, En) => "Is `ollama serve` running?",
            (S::Ollama, Kind::Unreachable, Nb) => "Kjører `ollama serve`?",
            (S::Ollama, Kind::Unreachable, Zh) => "`ollama serve` 是否正在运行？",
            (S::Custom, Kind::Unreachable, En) => "Check the base URL in Settings and your connection.",
            (S::Custom, Kind::Unreachable, Nb) => "Sjekk basis-URL-en i Innstillinger og tilkoblingen din.",
            (S::Custom, Kind::Unreachable, Zh) => "请检查设置中的基础 URL 和你的网络连接。",
            (S::OpenAi | S::Anthropic, Kind::Network, En) => "Check your internet connection (DNS / VPN / proxy) and try again.",
            (S::OpenAi | S::Anthropic, Kind::Network, Nb) => "Sjekk internettilkoblingen (DNS / VPN / proxy) og prøv igjen.",
            (S::OpenAi | S::Anthropic, Kind::Network, Zh) => "请检查网络连接（DNS / VPN / 代理）后重试。",
            (S::Local, Kind::Network, En) => "Check that your local-LLM server is reachable.",
            (S::Local, Kind::Network, Nb) => "Sjekk at den lokale LLM-serveren kan nås.",
            (S::Local, Kind::Network, Zh) => "请检查本地 LLM 服务器是否可以访问。",
            (S::Embeddings, _, _) | (S::Ollama | S::Custom, Kind::Network, _) => "",
        }
    }
}

/// Why the Copilot CLI didn't start, as Settings shows it.
pub fn copilot_cli_didnt_start(locale: Locale, cause: &str) -> String {
    match locale {
        Locale::En => format!("Couldn't start the Copilot CLI: {cause}"),
        Locale::Nb => format!("Kunne ikke starte Copilot CLI: {cause}"),
        Locale::ZhHans => format!("无法启动 Copilot CLI：{cause}"),
    }
}

fn join(locale: Locale, first: String, hint: &str) -> String {
    match (hint.is_empty(), locale) {
        (true, _) => first,
        (false, Locale::ZhHans) => format!("{first}{hint}"),
        (false, _) => format!("{first} {hint}"),
    }
}

/// A short diagnostic for logs: what failed and where, by host only. Never a
/// response body or a server's own words, so none of a provider's answer lands
/// in a log. The UI renders a `UserError` only through [`UserError::text`].
impl fmt::Display for UserError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            UserError::Text(text) => write!(f, "{text:?}"),
            UserError::Blocked { source } => write!(f, "blocked by {source}"),
            UserError::Llm { server, url, failure } => {
                let what = match failure {
                    LlmFailure::Timeout { .. } => "timed out",
                    LlmFailure::Unreachable => "unreachable",
                    LlmFailure::Network { .. } => "network error",
                };
                write!(f, "{server:?} at {}: {what}", host(url))
            }
            UserError::HttpStatus { status, from, .. } => write!(f, "{} answered HTTP {status}", host(from)),
            UserError::AnthropicServerError { status, .. } => write!(f, "Anthropic answered HTTP {status}"),
            UserError::AnthropicDropped { chars, .. } => write!(f, "Anthropic dropped after {chars} chars"),
            UserError::ApiKeyNotSet { provider, .. } => write!(f, "no {provider} API key"),
            UserError::Copilot { failure, .. } => write!(f, "Copilot {failure:?}"),
            UserError::CopilotCliStart { wrong_protocol, .. } => {
                write!(f, "Copilot CLI didn't start (wrong protocol: {wrong_protocol})")
            }
            UserError::GitHub(GitHubProblem::Status(status)) => write!(f, "GitHub answered HTTP {status}"),
            UserError::GitHub(problem) => write!(f, "GitHub {problem:?}"),
            UserError::UnknownProvider { provider, .. } => write!(f, "unknown provider {provider:?}"),
        }
    }
}

/// `url`'s host, or `url` itself when it isn't one (a service's name).
fn host(url: &str) -> String {
    reqwest::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_else(|| url.to_string())
}

impl std::error::Error for UserError {}

#[cfg(test)]
mod tests {
    use super::*;

    fn llm(server: LlmServer, url: &str, failure: LlmFailure) -> UserError {
        UserError::Llm { server, url: url.into(), failure }
    }

    #[test]
    fn llm_errors_keep_the_url_and_cause() {
        let e = llm(LlmServer::Ollama, "http://localhost:11434", LlmFailure::Unreachable);
        assert_eq!(e.text(Locale::En), "Couldn't reach http://localhost:11434. Is `ollama serve` running?");
        assert_eq!(e.text(Locale::ZhHans), "无法连接到 http://localhost:11434。`ollama serve` 是否正在运行？");
        let t = llm(LlmServer::Custom, "https://x.ai/v1", LlmFailure::Timeout { secs: Some(90) });
        assert_eq!(t.text(Locale::En), "Timed out after 90s waiting for https://x.ai/v1. Try again, or pick a faster model.");
        assert_eq!(t.text(Locale::Nb), "Fikk ikke svar fra https://x.ai/v1 innen 90 s. Prøv igjen, eller velg en raskere modell.");
        let n = llm(LlmServer::Anthropic, "https://api.anthropic.com", LlmFailure::Network { cause: "dns error".into() });
        assert_eq!(n.text(Locale::Nb), "Nettverksfeil mot Anthropic: dns error. Sjekk internettilkoblingen (DNS / VPN / proxy) og prøv igjen.");
    }

    #[test]
    fn an_embeddings_timeout_says_it_was_embeddings() {
        let t = llm(LlmServer::Embeddings, "http://localhost:11434", LlmFailure::Timeout { secs: None });
        assert_eq!(t.text(Locale::En), "Timed out waiting for embeddings from http://localhost:11434.");
        assert!(t.text(Locale::Nb).contains("embeddinger"));
        assert!(t.text(Locale::ZhHans).contains("嵌入"));
    }

    #[test]
    fn a_custom_endpoint_status_is_a_sentence_in_each_language() {
        let e = UserError::HttpStatus {
            status: 404,
            from: "https://x.ai/v1".into(),
            hint: Some(ErrorText::CustomEndpointNotFound),
            body: "no such model".into(),
        };
        assert!(e.text(Locale::En).starts_with("https://x.ai/v1 answered HTTP 404. "));
        assert!(e.text(Locale::Nb).starts_with("https://x.ai/v1 svarte med HTTP 404. "));
        assert!(e.text(Locale::ZhHans).starts_with("https://x.ai/v1 返回了 HTTP 404。"));
        assert!(e.text(Locale::Nb).ends_with("no such model"));
    }

    #[test]
    fn display_is_never_a_sentence() {
        let e = UserError::Text(ErrorText::NoAudioStored);
        assert_eq!(e.to_string(), "NoAudioStored");
    }

    #[test]
    fn display_keeps_a_providers_answer_out_of_logs() {
        let e = UserError::HttpStatus {
            status: 500,
            from: "https://user:secret@x.ai/v1/chat?key=abc".into(),
            hint: None,
            body: "the whole meeting transcript".into(),
        };
        assert_eq!(e.to_string(), "x.ai answered HTTP 500");
        let e = UserError::AnthropicServerError { status: 529, detail: "overloaded: transcript".into() };
        assert!(!e.to_string().contains("transcript"));
        let e = llm(LlmServer::Custom, "https://x.ai/v1?key=abc", LlmFailure::Network { cause: "dns".into() });
        assert_eq!(e.to_string(), "Custom at x.ai: network error");
        let e = UserError::Copilot { failure: CopilotFailure::Refused, cause: "said the summary".into() };
        assert!(!e.to_string().contains("summary"));
    }

    #[test]
    fn a_copilot_cli_that_wont_start_points_to_settings() {
        let e = UserError::CopilotCliStart { cause: "spawn failed".into(), version: "1.0.4", wrong_protocol: false };
        assert!(e.fixed_in_settings());
        assert_eq!(
            e.text(Locale::En),
            "Couldn't start the Copilot CLI: spawn failed. If it's older or newer than version 1.0.4, download the one Humla supports in Settings."
        );
        assert!(e.text(Locale::ZhHans).starts_with("无法启动 Copilot CLI：spawn failed。"));
        assert!(e.text(Locale::Nb).contains("Innstillinger"));
    }
}

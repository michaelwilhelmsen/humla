use crate::interface_language::Locale;
use super::SettingsPath;
use crate::interface_language::spacing::zh;

/// A cloud provider's key is missing; `provider` is its name.
pub fn api_key_not_set(locale: Locale, provider: &str, path: SettingsPath) -> String {
    let path = path.get(locale);
    match locale {
        Locale::En => format!("{provider} API key not set. Add one in {path}."),
        Locale::Nb => format!("API-nøkkel for {provider} er ikke lagt inn. Legg inn en i {path}."),
        Locale::ZhHans => format!("尚未设置{}的 API 密钥。请在{path}中添加。", zh(provider)),
    }
}

/// A stored provider id Humla doesn't know, or one that can't do this job.
pub fn unknown_provider(locale: Locale, provider: &str, path: SettingsPath) -> String {
    let path = path.get(locale);
    match locale {
        Locale::En => format!("Unknown provider “{provider}”. Pick one in {path}."),
        Locale::Nb => format!("Ukjent leverandør «{provider}». Velg en i {path}."),
        Locale::ZhHans => format!("未知的服务提供商“{provider}”。请在{path}中选择一个。"),
    }
}

pub fn embedding_model_cant_chat(locale: Locale, model: &str) -> String {
    match locale {
        Locale::En => format!("“{model}” is an embedding model and can't chat — pick a chat model in Settings → Chat."),
        Locale::Nb => format!("«{model}» er en embedding-modell og kan ikke chatte – velg en chatmodell i Innstillinger → Chat."),
        Locale::ZhHans => format!("“{model}”是嵌入模型，无法聊天。请在“设置”→“聊天”中选择聊天模型。"),
    }
}

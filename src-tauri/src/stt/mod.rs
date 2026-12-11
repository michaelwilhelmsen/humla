//! STT provider abstraction. See docs/design/stt-adapter.md for rationale.

mod adapter;
mod config;
mod custom;
mod deepgram;
mod groq;
mod keychain;
mod local;
mod openai;
mod openai_compat;
mod parakeet;

use std::path::PathBuf;

pub use adapter::{BatchSttAdapter, TranscribeCtx, TranscribeResult, Word};
pub use config::{from_legacy_settings, ProviderConfig, TranscribeConfig};
#[cfg(test)]
pub use config::{CustomConfig, DeepgramConfig, LocalWhisperConfig, OpenAiConfig};
pub use custom::CustomAdapter;
pub use keychain::keychain_account_for;
pub use deepgram::DeepgramAdapter;
pub use groq::GroqAdapter;
pub use local::LocalWhisperAdapter;
pub use openai::OpenAiAdapter;
pub use parakeet::ParakeetAdapter;

use crate::local_whisper;

/// What a local model needs at dispatch time, which can't live in
/// `ProviderConfig`: Whisper's shared context, model file and GPU flag, or
/// the Parakeet sidecar's runner and the model it serves.
pub enum LocalDeps {
    Whisper {
        shared: local_whisper::SharedContext,
        model_path: PathBuf,
        use_gpu: bool,
    },
    Parakeet {
        runner: std::sync::Arc<crate::parakeet::Runner>,
        app: tauri::AppHandle,
        model: &'static local_whisper::ModelInfo,
    },
}

/// Build the right adapter for the given config. Boxed because the trait is
/// dyn-dispatched; allocation cost is irrelevant next to network or
/// inference latency.
///
/// `local_deps` is required for `ProviderConfig::Local` and unused for
/// other variants. Constructed by the caller because `ProviderConfig`
/// can't carry runtime state.
pub fn build_adapter(
    cfg: &ProviderConfig,
    local_deps: Option<LocalDeps>,
) -> Box<dyn BatchSttAdapter> {
    match cfg {
        ProviderConfig::OpenAi(_) => Box::new(OpenAiAdapter::new()),
        ProviderConfig::Local(local_cfg) => {
            match local_deps.expect("LocalDeps required for ProviderConfig::Local") {
                LocalDeps::Whisper { shared, model_path, use_gpu } => Box::new(LocalWhisperAdapter::new(
                    shared,
                    model_path,
                    use_gpu,
                    local_whisper::Preset::from_setting(&local_cfg.preset),
                )),
                LocalDeps::Parakeet { runner, app, model } => Box::new(ParakeetAdapter::new(runner, app, model)),
            }
        }
        ProviderConfig::Groq(_) => Box::new(GroqAdapter::new()),
        ProviderConfig::Deepgram(_) => Box::new(DeepgramAdapter::new()),
        ProviderConfig::Custom(_) => Box::new(CustomAdapter::new()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_openai_adapter_returns_openai() {
        let cfg = ProviderConfig::OpenAi(OpenAiConfig {
            model: "whisper-1".to_string(),
            base_url: None,
        });
        let adapter = build_adapter(&cfg, None);
        assert_eq!(adapter.provider_id(), "openai");
    }

    #[test]
    fn build_local_adapter_returns_local() {
        use parking_lot::Mutex;
        use std::sync::Arc;

        let cfg = ProviderConfig::Local(LocalWhisperConfig {
            model_id: "large-v3-turbo-q5".to_string(),
            preset: "quality".to_string(),
            use_gpu: true,
        });
        let deps = LocalDeps::Whisper {
            shared: Arc::new(Mutex::new(None)),
            model_path: PathBuf::from("/tmp/test.bin"),
            use_gpu: true,
        };
        let adapter = build_adapter(&cfg, Some(deps));
        assert_eq!(adapter.provider_id(), "local");
    }

    #[test]
    #[should_panic(expected = "LocalDeps required")]
    fn build_local_without_deps_panics() {
        let cfg = ProviderConfig::Local(LocalWhisperConfig {
            model_id: "any".to_string(),
            preset: "quality".to_string(),
            use_gpu: true,
        });
        let _ = build_adapter(&cfg, None);
    }
}

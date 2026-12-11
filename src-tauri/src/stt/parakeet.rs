//! On-device Parakeet TDT through the sidecar's `asr-serve`. It takes
//! no prompt, so vocabulary and trailing context don't reach it.

use std::path::Path;
use std::sync::Arc;

use anyhow::Result;
use async_trait::async_trait;
use tauri::AppHandle;

use crate::local_whisper::ModelInfo;
use crate::parakeet::Runner;
use crate::stt::adapter::{BatchSttAdapter, TranscribeCtx, TranscribeResult};

pub struct ParakeetAdapter {
    runner: Arc<Runner>,
    app: AppHandle,
    model: &'static ModelInfo,
}

impl ParakeetAdapter {
    pub fn new(runner: Arc<Runner>, app: AppHandle, model: &'static ModelInfo) -> Self {
        Self { runner, app, model }
    }
}

#[async_trait]
impl BatchSttAdapter for ParakeetAdapter {
    #[cfg(test)]
    fn provider_id(&self) -> &'static str {
        "local"
    }

    fn supports_word_timestamps(&self, _model: &str) -> bool {
        true
    }

    async fn transcribe(&self, ctx: TranscribeCtx<'_>, audio: &Path) -> Result<TranscribeResult> {
        self.runner.transcribe(&self.app, self.model, audio, ctx.language).await
    }
}

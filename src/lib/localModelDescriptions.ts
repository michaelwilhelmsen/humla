import { msg } from "@lingui/core/macro";
import type { MessageDescriptor } from "@lingui/core";

/** The line under each local model in Settings, by the id `local_whisper::MODELS` gives it. */
export const LOCAL_MODEL_DESCRIPTIONS: Record<string, MessageDescriptor> = {
  "large-v3-turbo-q5": msg`Multilingual. ~10× realtime on Apple Silicon. The recommended default for almost all use.`,
  "large-v3-q5": msg`Multilingual. Slower than Turbo, and the most accurate on dense or noisy audio.`,
  "large-v2-q5": msg`Multilingual. The previous Large generation; sometimes better than v3 on accented speech.`,
  "medium-q5": msg`Multilingual. Smaller and faster than Large on slower Macs; less accurate on dense or technical speech.`,
  "nb-whisper-large-q5": msg`Norwegian, fine-tuned by the National Library of Norway. Noticeably worse on other languages.`,
  "pianissimo-no": msg`Norwegian, by Klang. Runs on the Neural Engine: many times faster than NB Whisper and as accurate on meetings. Names from your vocabulary are corrected after transcription.`,
  "parakeet-v3": msg`25 European languages, by NVIDIA. Runs on the Neural Engine, many times faster than Whisper. No custom vocabulary.`,
};

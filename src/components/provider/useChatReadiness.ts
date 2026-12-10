import { useEffect, useState } from "react";
import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import { ipc } from "../../lib/ipc";
import { DEFAULTS } from "../../pages/settings/types";
import { isEmbeddingModel, isOllamaUrl } from "../../lib/localModels";
import { useOllamaProbe } from "./useOllamaProbe";
import { useProviderKey } from "./useProviderKey";
import { copilotHint, useCopilotStatus } from "./useCopilot";

/** What still stands in the way of chat, `text` empty when nothing does.
 *  `saysWhere`: the text names where to fix it (above, or Settings → Chat). */
export type ChatHint = { text: string; saysWhere: boolean };

export const NO_HINT: ChatHint = { text: "", saysWhere: false };

const plain = (text: string): ChatHint => ({ text, saysWhere: false });
const located = (text: string): ChatHint => ({ text, saysWhere: true });

/** What still stands between a local chat provider and a working chat. Shared
 *  by the Settings tab and the Note pane so the two can't answer the same
 *  question differently; `where` is the only thing that varies, since one
 *  reader has the controls in front of them and the other does not.
 *
 *  Off Ollama's port the runtime is LM Studio, llama-server, vLLM or mlx, so
 *  the advice names the server the user actually runs (#179) — `ollama pull` is
 *  not a command they have. */
export function localChatHint({
  reachable,
  installed,
  model,
  baseUrl,
  where,
}: {
  reachable: boolean | null;
  installed: string[] | null;
  model: string;
  baseUrl: string;
  where: "above" | "settings";
}): ChatHint {
  const above = where === "above";
  if (reachable === false) {
    if (isOllamaUrl(baseUrl)) return plain(t`Start or install Ollama — it's detected automatically.`);
    return located(
      above
        ? t`Couldn't reach the local server at ${baseUrl} — start it, or check the URL above.`
        : t`Couldn't reach the local server at ${baseUrl} — start it, or check the URL in Settings → Chat.`,
    );
  }
  if (!model) return located(above ? t`Choose a chat model above.` : t`Choose a chat model in Settings → Chat.`);
  if (isEmbeddingModel(model))
    return located(
      above
        ? t`“${model}” is an embedding model — pick a chat model above.`
        : t`“${model}” is an embedding model — pick a chat model in Settings → Chat.`,
    );
  if (installed && !installed.includes(model)) {
    if (isOllamaUrl(baseUrl)) return plain(t`“${model}” isn't installed on the server — run ollama pull ${model}.`);
    return located(
      above
        ? t`“${model}” isn't one of the models the local server lists — pick another above.`
        : t`“${model}” isn't one of the models the local server lists — pick another in Settings → Chat.`,
    );
  }
  if (reachable === null) return plain(t`Checking the local server…`);
  return NO_HINT;
}

/** The same ladder for a cloud provider: a key, then a model. One copy, so the
 *  Settings tab and the Note pane can't answer differently.
 *
 *  `requireModel` is off for the pane: both cloud resolvers fall back to a
 *  default model, so an unset one is not something the reader has to fix —
 *  and the pane has no picker to fix it with. */
export function cloudChatHint({
  hasKey,
  model,
  providerLabel,
  where,
  requireModel = true,
}: {
  hasKey: boolean;
  model: string;
  providerLabel: string;
  where: "above" | "settings";
  requireModel?: boolean;
}): ChatHint {
  const above = where === "above";
  if (!hasKey)
    return located(
      above
        ? t`Add your ${providerLabel} key above to use chat.`
        : t`Add your ${providerLabel} key in Settings → Chat to use chat.`,
    );
  if (requireModel && !model)
    return located(above ? t`Choose a chat model above.` : t`Choose a chat model in Settings → Chat.`);
  return NO_HINT;
}

/** The ladder for the custom endpoint (#173): a base URL, then a model. Its key
 *  is optional, so a missing one is never what stands in the way. */
export function customChatHint({
  baseUrl,
  model,
  where,
}: {
  baseUrl: string;
  model: string;
  where: "above" | "settings";
}): ChatHint {
  const above = where === "above";
  if (!baseUrl.trim())
    return located(
      above
        ? t`Add the custom endpoint's base URL above.`
        : t`Add the custom endpoint's base URL in Settings → Chat.`,
    );
  if (!model.trim())
    return located(
      above
        ? t`Type a chat model for the custom endpoint above.`
        : t`Type a chat model for the custom endpoint in Settings → Chat.`,
    );
  return NO_HINT;
}

// Chat readiness for the Note's Chat tab (issue #44): what's still missing
// before a chat can run, so the panel shows a setup prompt instead of a dead
// input. Settings are read once on mount — they only change from the Settings
// dialog, which isn't open while chatting. Every provider hook runs
// unconditionally (rules of hooks); the local probe parks itself on cloud chat.
export function useChatReadiness() {
  // The hint is built in the interface language, so a change of language re-renders.
  useLingui();
  const [loading, setLoading] = useState(true);
  const [provider, setProvider] = useState(DEFAULTS.chat_provider);
  const [model, setModel] = useState(DEFAULTS.chat_model);
  const [baseUrl, setBaseUrl] = useState(DEFAULTS.local_llm_base_url);
  const [customBaseUrl, setCustomBaseUrl] = useState(DEFAULTS.custom_base_url);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      ipc.getSetting("chat_provider"),
      ipc.getSetting("chat_model"),
      ipc.getSetting("copilot_chat_model"),
      ipc.getSetting("local_llm_base_url"),
      ipc.getSetting("custom_chat_model"),
      ipc.getSetting("custom_base_url"),
    ])
      .then(([p, m, copilotModel, b, customModel, customUrl]) => {
        if (cancelled) return;
        const chosen = p || DEFAULTS.chat_provider;
        setProvider(chosen);
        // Copilot and a custom endpoint answer on model settings of their own,
        // not the shared one.
        setModel(
          chosen === "copilot"
            ? copilotModel || DEFAULTS.copilot_chat_model
            : chosen === "custom"
              ? customModel || DEFAULTS.custom_chat_model
              : m || DEFAULTS.chat_model,
        );
        setBaseUrl(b || DEFAULTS.local_llm_base_url);
        setCustomBaseUrl(customUrl || DEFAULTS.custom_base_url);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const isOllama = provider === "ollama";
  const isAnthropic = provider === "anthropic";
  const isCopilot = provider === "copilot";
  const isCustom = provider === "custom";
  const key = useProviderKey("openai", { enabled: !isOllama && !isAnthropic && !isCopilot && !isCustom });
  const anthropicKey = useProviderKey("anthropic", { enabled: isAnthropic });
  const copilot = useCopilotStatus({ enabled: !loading && isCopilot });
  const { reachable, installed } = useOllamaProbe(baseUrl, { enabled: isOllama });

  let hint = NO_HINT;
  if (loading) {
    hint = NO_HINT;
  } else if (isOllama) {
    hint = localChatHint({ reachable, installed, model, baseUrl, where: "settings" });
  } else if (isCopilot) {
    hint = copilotHint(copilot, "settings");
  } else if (isCustom) {
    hint = customChatHint({ baseUrl: customBaseUrl, model, where: "settings" });
  } else {
    hint = cloudChatHint({
      hasKey: isAnthropic ? anthropicKey.hasKey : key.hasKey,
      model,
      providerLabel: isAnthropic ? "Anthropic" : "OpenAI",
      where: "settings",
      requireModel: false,
    });
  }
  const ready = !loading && hint.text === "";

  return { loading, ready, hint: hint.text, hintSaysWhere: hint.saysWhere, provider, model, baseUrl };
}

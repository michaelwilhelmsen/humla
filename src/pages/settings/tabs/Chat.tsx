import { useCallback, useEffect, useState } from "react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { open as openExternal } from "@tauri-apps/plugin-shell";
import { Row, Section } from "../components/Section";
import { Select } from "../../../components/ui/Select";
import { OllamaConnect } from "../../../components/provider/OllamaConnect";
import { ProviderKeyCard } from "../../../components/provider/ProviderKeyCard";
import { CommandSnippet } from "../../../components/CommandSnippet";
import { useOllamaProbe } from "../../../components/provider/useOllamaProbe";
import {
  cloudChatHint,
  customChatHint,
  localChatHint,
} from "../../../components/provider/useChatReadiness";
import { useEmbedProbe } from "../../../components/provider/useEmbedProbe";
import { useProviderKey } from "../../../components/provider/useProviderKey";
import { useCloudModels } from "../../../components/provider/useCloudModels";
import { CopilotCard } from "../../../components/provider/CopilotCard";
import { CustomEndpointCard, CustomModelField } from "../../../components/provider/CustomEndpoint";
import { copilotHint, useCopilotStatus } from "../../../components/provider/useCopilot";
import { CHAT_PROVIDERS } from "../types";
import {
  EMBEDDING_OLLAMA_MODEL,
  RECOMMENDED_OLLAMA_MODEL,
  isOllamaUrl,
} from "../../../lib/localModels";
import { ipc } from "../../../lib/ipc";
import { useWorkspaceScope, useLocalOnly } from "../../../lib/orgPolicy";
import { ManagedRow } from "../ManagedRow";
import { enforcedLlmProvider } from "./Summary";
import type { SettingsHook } from "../useSettings";

// AI Chat provider setting (issue #44). A dedicated provider choice, separate
// from transcription/summary: OpenAI (cloud, shared key) or Ollama (local).
// No chat behaviour yet — just the choice, its persistence, and a readiness
// prompt saying exactly what's still missing. The embedding model is
// auto-derived (text-embedding-3-small / embeddinggemma) and not surfaced here;
// its setup lands with semantic retrieval.
/** Whether a stored chat model id belongs to the given provider. Local ids are
 *  arbitrary strings, so nothing is claimed about them. */
export function modelSuitsProvider(model: string, provider: string): boolean {
  if (!model) return true;
  if (provider === "anthropic") return model.startsWith("claude-");
  if (provider === "openai") return !model.startsWith("claude-");
  return true;
}

export function ChatTab({ s, update }: Pick<SettingsHook, "s" | "update">) {
  const { t } = useLingui();
  const { managed, known } = useLocalOnly();
  const workspaceScope = useWorkspaceScope();
  const provider = managed ? enforcedLlmProvider(s.chat_provider, s.custom_base_url, "ollama") : s.chat_provider;
  const isOllama = provider === "ollama" || (managed !== null && provider === "local");
  const isAnthropic = known && provider === "anthropic";
  const isCopilot = known && provider === "copilot";
  const isCustom = provider === "custom";
  // Every hook runs unconditionally (rules of hooks); the probe parks itself
  // when chat isn't on Ollama, and the listing when no Anthropic key is stored.
  const isOpenAi = known && !isOllama && provider !== "anthropic" && provider !== "copilot" && !isCustom;
  const key = useProviderKey("openai", { enabled: isOpenAi });
  const anthropicKey = useProviderKey("anthropic", { enabled: isAnthropic });
  const copilot = useCopilotStatus({ enabled: isCopilot });
  const openaiModels = useCloudModels("openai", key.hasKey, s.chat_model, { enabled: isOpenAi });
  const anthropicModels = useCloudModels("anthropic", anthropicKey.hasKey, s.chat_model, {
    enabled: isAnthropic,
  });
  const { reachable, installed } = useOllamaProbe(s.local_llm_base_url, { enabled: isOllama });
  // The embedder's own address and name (#179), each empty meaning "follow the
  // chat server / embeddinggemma" — mirrored by `resolve_embed` in
  // src-tauri/src/commands/chat.rs, which resolves the same two blanks.
  const embedUrl = s.embed_base_url.trim() || s.local_llm_base_url;
  const embedModel = s.embed_model.trim() || EMBEDDING_OLLAMA_MODEL;
  const embed = useEmbedProbe(embedUrl, embedModel, { enabled: isOllama });
  const embedDims = embed.dims;
  const embedError = embed.error;

  // Readiness — reflect exactly what's missing before chat can run. The local
  // ladder is `localChatHint`, shared with the Note pane's own readiness.
  let ready = false;
  let hint = "";
  if (isOllama) {
    hint = localChatHint({
      reachable,
      installed,
      model: s.chat_model,
      baseUrl: s.local_llm_base_url,
      where: "above",
    }).text;
    ready = hint === "";
  } else if (isCopilot) {
    hint = copilotHint(copilot, "above").text;
    ready = hint === "";
  } else if (isCustom) {
    hint = customChatHint({ baseUrl: s.custom_base_url, model: s.custom_chat_model, where: "above" }).text;
    ready = hint === "";
  } else {
    hint = cloudChatHint({
      hasKey: isAnthropic ? anthropicKey.hasKey : key.hasKey,
      model: s.chat_model,
      providerLabel: isAnthropic ? "Anthropic" : "OpenAI",
      where: "above",
    }).text;
    ready = hint === "";
  }

  // Show the stored value even when it isn't a known option (e.g. an empty
  // choice, or a model list the app doesn't hard-code) so nothing looks blank.
  const openaiModelOptions = [
    ...(s.chat_model === "" ? [{ value: "", label: t`Choose a model…` }] : []),
    ...openaiModels,
  ];

  return (
    <Section title={t`AI Chat`} scope={workspaceScope}>
      <p className="text-xs text-[var(--color-text-muted)] leading-relaxed py-3.5">
        <Trans>Workspace chat is set under Account → Workspace chat.</Trans>
      </p>
      {managed ? (
        <ManagedRow
          label={t`Provider`}
          source={managed.source}
          reason={managed.reason}
          control={
            <Select value={isOllama ? "ollama" : provider} onChange={() => {}} options={CHAT_PROVIDERS} disabled />
          }
        />
      ) : (
        <Row
          label={t`Provider`}
          description={t`Local keeps your notes on your Mac. The others send them to the provider.`}
          control={
            <Select
              value={s.chat_provider}
              onChange={(v) => {
                void update("chat_provider", v);
                // One `chat_model` serves every provider, so a switch can leave
                // a Claude id on OpenAI or the reverse. Clear it rather than
                // carry it: "" is the state the tab already draws as
                // "Choose a model…".
                if (!modelSuitsProvider(s.chat_model, v)) void update("chat_model", "");
              }}
              options={CHAT_PROVIDERS}
            />
          }
        />
      )}

      {isAnthropic && (
        <>
          <Row
            label={t`Model`}
            control={
              <Select
                value={s.chat_model}
                onChange={(v) => update("chat_model", v)}
                options={
                  s.chat_model === ""
                    ? [{ value: "", label: t`Choose a model…` }, ...anthropicModels]
                    : anthropicModels
                }
              />
            }
          />
          <ProviderKeyCard provider="anthropic" />
          {/* Anthropic serves no embeddings endpoint, so retrieval here is the
              keyword half only. */}
          <p className="text-xs text-[var(--color-text-muted)] py-3">
            <Trans>Keyword search only.</Trans>
          </p>
        </>
      )}

      {isCopilot && (
        <>
          <CopilotCard
            copilot={copilot}
            model={s.copilot_chat_model}
            onModelChange={(v) => update("copilot_chat_model", v)}
            modelDescription=""
          />
          <p className="text-xs text-[var(--color-text-muted)] py-3">
            <Trans>Keyword search only.</Trans>
          </p>
        </>
      )}

      {isCustom && (
        <>
          <CustomEndpointCard
            baseUrl={s.custom_base_url}
            onBaseUrlChange={(v) => update("custom_base_url", v)}
            testModel={s.custom_chat_model}
          />
          <CustomModelField
            value={s.custom_chat_model}
            onChange={(v) => update("custom_chat_model", v)}
            description={t`Must support tool calling.`}
          />
          <p className="text-xs text-[var(--color-text-muted)] py-3">
            <Trans>Keyword search only.</Trans>
          </p>
        </>
      )}

      {isOpenAi && (
        <>
          <Row
            label={t`Model`}
            control={
              <Select
                value={s.chat_model}
                onChange={(v) => update("chat_model", v)}
                options={openaiModelOptions}
              />
            }
          />
          <ProviderKeyCard
            provider="openai"
            description={t`Shared with transcription and summaries.`}
          />
        </>
      )}

      {isOllama && (
        <>
          <OllamaConnect
            baseUrl={s.local_llm_base_url}
            onBaseUrlChange={(v) => update("local_llm_base_url", v)}
            model={s.chat_model}
            onModelChange={(v) => update("chat_model", v)}
          />
          {isOllamaUrl(s.local_llm_base_url) && (
            <div className="py-3 space-y-2">
              <p className="text-xs text-[var(--color-text-muted)]">
                <Trans>
                  Runs fully offline. Don't have Ollama yet?{" "}
                  <button
                    type="button"
                    onClick={() => openExternal("https://ollama.com/download")}
                    className="underline hover:text-[var(--color-text)]"
                  >
                    Install Ollama
                  </button>
                  , then pull a tool-calling-capable model:
                </Trans>
              </p>
              <CommandSnippet
                command={`ollama pull ${s.chat_model || RECOMMENDED_OLLAMA_MODEL}`}
                ariaLabel={t`Copy Ollama pull command`}
              />
            </div>
          )}

          {/* Semantic retrieval (#48, #179). Optional — chat degrades to
              keyword-only — so this never blocks the readiness gate above.
              The embedder needs its own address because the chat server is
              often not the one that can embed: mlx_lm.server serves no
              /v1/embeddings at all, and llama-server wants its own process. */}
          <div className="py-3 space-y-3 border-t border-[var(--color-line)]">
            <p className="text-xs text-[var(--color-text-muted)]">
              <Trans>
                Semantic search finds answers by meaning, yielding much better results when searching. It
                needs an embedding model.
              </Trans>
            </p>
            <Row
              label={t`Embedding server`}
              control={
                <input
                  type="url"
                  value={s.embed_base_url}
                  onChange={(e) => update("embed_base_url", e.target.value)}
                  placeholder={s.local_llm_base_url}
                  aria-label={t`Embedding server URL`}
                  className="w-56 text-sm px-3 py-1.5 rounded-md border border-[var(--color-line-visible)] bg-[var(--color-surface)] focus:border-[var(--color-text-muted)] transition-colors"
                />
              }
            />
            <Row
              label={t`Embedding model`}
              control={
                <input
                  type="text"
                  value={s.embed_model}
                  onChange={(e) => update("embed_model", e.target.value)}
                  placeholder={EMBEDDING_OLLAMA_MODEL}
                  aria-label={t`Embedding model`}
                  className="w-56 text-sm px-3 py-1.5 rounded-md border border-[var(--color-line-visible)] bg-[var(--color-surface)] focus:border-[var(--color-text-muted)] transition-colors"
                />
              }
            />
            {embed.checking && (
              <p className="text-xs text-[var(--color-text-muted)]">
                <Trans>Checking the embedder…</Trans>
              </p>
            )}
            {!embed.checking && embedDims !== null && (
              <p className="text-xs text-[var(--color-success)]">
                <Trans>
                  Semantic search ready ✓ — {embedModel} answered with {embedDims} dimensions.
                </Trans>
              </p>
            )}
            {!embed.checking && embedError && (
              <>
                <p className="text-xs text-[var(--color-warning-text)]">
                  <Trans>
                    {embedModel} didn't answer at {embedUrl} — chat searches by keyword only.
                  </Trans>{" "}
                  {embedError}
                </p>
                {isOllamaUrl(embedUrl) && (
                  <CommandSnippet
                    command={`ollama pull ${embedModel}`}
                    ariaLabel={t`Copy embedding-model pull command`}
                  />
                )}
              </>
            )}
            {/* Vectors are keyed by the model's name, so a working embedder and an
                embedded corpus are two different facts — and only the first is
                what the probe above establishes. */}
            {!embed.checking && embed.dims !== null && <EmbedCorpusLine model={embedModel} />}
          </div>
        </>
      )}

      <Row label={t`Status`}>
        <span className={ready ? "text-xs text-[var(--color-success)]" : "text-xs text-[var(--color-warning)]"}>
          {ready ? t`Ready ✓` : t`Setup needed`}
        </span>
        {!ready && hint && (
          <p className="text-xs text-[var(--color-text-muted)] mt-1">{hint}</p>
        )}
      </Row>

      <RebuildIndexRow />
    </Section>
  );
}

// Rebuild the whole library's retrieval index (issues #104, #122).
//
// NOT behind developer mode (#122). Hiding it meant a user whose library predates a
// chunking change had worse chat retrieval over their own notes than over a shared
// workspace's — the server rebuilds its index on deploy, the client never did — with
// nothing on screen to explain the gap or fix it.
//
// It stays quiet when there is nothing to repair. `chat_stale_note_count` reports how
// many notes still hold chunks from an older chunker, so this renders as a plain
// status line on a current library and as an actionable prompt only when it isn't.
// That is what makes it safe to show by default: a permanently visible "rebuild"
// button trains people to either ignore it or press it pointlessly, and pressing it
// pointlessly spends their embedding key.
type RebuildState =
  | { kind: "idle" }
  | { kind: "running" }
  | { kind: "done"; count: number }
  | { kind: "error"; message: string };

/** How many notes a rebuild would repair. `"loading"` on first read and `"unknown"`
 *  when the count could not be read — deliberately NOT collapsed into `0`, because
 *  `0` renders "Up to date ✓", which is a stronger claim than the one we'd be
 *  avoiding. Not knowing and knowing-it's-fine are different facts. */
type StaleCount = { kind: "loading" } | { kind: "unknown" } | { kind: "known"; count: number };

/** Whether the corpus is embedded under the model now in force (#179). The probe
 *  above answers "can this embedder be reached"; vectors are keyed by the model's
 *  name, so that says nothing about whether any note is findable through it. A
 *  count of 0 is deliberately silent — a correct state needs no line. */
function EmbedCorpusLine({ model }: { model: string }) {
  const { t } = useLingui();
  const [pending, setPending] = useState<number | null>(null);
  const [running, setRunning] = useState(false);

  const read = useCallback(() => {
    ipc
      .chatUnembeddedNoteCount()
      .then(setPending)
      .catch(() => setPending(null));
  }, []);
  // Re-read when the model changes: the whole point is that the answer is
  // per-model.
  useEffect(read, [read, model]);

  async function embedNow() {
    setRunning(true);
    try {
      await ipc.chatEmbedMissing();
    } finally {
      setRunning(false);
      read();
    }
  }

  if (pending === null || pending === 0) return null;
  return (
    <div className="space-y-2">
      <p className="text-xs text-[var(--color-warning-text)]">
        <Plural
          value={pending}
          one={`# note isn’t embedded with ${model} yet. Chat finds it by keyword only until then.`}
          other={`# notes aren’t embedded with ${model} yet. Chat finds them by keyword only until then.`}
        />
      </p>
      <button className="nd-btn" onClick={() => void embedNow()} disabled={running}>
        {running ? t`Embedding…` : t`Embed now`}
      </button>
    </div>
  );
}

function RebuildIndexRow() {
  const { t } = useLingui();
  const [state, setState] = useState<RebuildState>({ kind: "idle" });
  const [stale, setStale] = useState<StaleCount>({ kind: "loading" });

  // Re-read on mount and once a rebuild has FINISHED — `state.kind` changes on the way
  // into "running" too, so `done` is filtered explicitly rather than relying on the
  // dependency to do it: an extra count during the rebuild would contend with its
  // per-note locking for a number that cannot have settled yet.
  const settled = state.kind === "done";
  useEffect(() => {
    let live = true;
    ipc
      .chatStaleNoteCount()
      .then((n) => live && setStale({ kind: "known", count: n }))
      .catch(() => live && setStale({ kind: "unknown" }));
    return () => {
      live = false;
    };
  }, [settled]);

  async function rebuild() {
    setState({ kind: "running" });
    try {
      setState({ kind: "done", count: await ipc.chatRebuildIndex() });
    } catch (e) {
      setState({ kind: "error", message: String(e) });
    }
  }

  const running = state.kind === "running";

  return (
    <Row label={t`Chat search index`}>
      {stale.kind === "loading" && (
        <span className="text-xs text-[var(--color-text-muted)]">
          <Trans>Checking…</Trans>
        </span>
      )}
      {/* Couldn't read the count: say so rather than claiming either state. Offering
          the rebuild here would be an action on unknown state; claiming "up to date"
          would be the unverified assertion this whole row exists to avoid. */}
      {stale.kind === "unknown" && (
        <span className="text-xs text-[var(--color-text-muted)]">
          <Trans>Couldn't check the index.</Trans>
        </span>
      )}
      {stale.kind === "known" && stale.count === 0 && (
        <span className="text-xs text-[var(--color-success)]">
          <Trans>Up to date ✓</Trans>
        </span>
      )}
      {stale.kind === "known" && stale.count > 0 && (
        <>
          {/* `--color-warning-text` (not `--color-warning`) — the readable variant, per
              globals.css: raw warning gold doesn't clear AAA as body text. */}
          <p className="text-xs text-[var(--color-warning-text)]">
            <Plural
              value={stale.count}
              one="# recording uses an older index. Chat can't tell who spoke in it."
              other="# recordings use an older index. Chat can't tell who spoke in them."
            />
          </p>
          <button className="nd-btn mt-2" onClick={() => void rebuild()} disabled={running}>
            {running ? t`Rebuilding…` : t`Rebuild now`}
          </button>
          <p className="text-xs text-[var(--color-text-muted)] mt-1">
            <Trans>Uses your key, a few cents at most. Notes aren't changed.</Trans>
          </p>
        </>
      )}
      {state.kind === "done" && (
        <p className="text-xs text-[var(--color-success)] mt-1">
          {/* Deliberately not "Rebuilt {count} of {stale}" — the rebuild walks the whole
              library, so this number is larger than the stale count it was offered for,
              and pairing them would read as a discrepancy. */}
          <Plural value={state.count} one="Index rebuilt across # note ✓" other="Index rebuilt across # notes ✓" />
        </p>
      )}
      {state.kind === "error" && (
        <p className="text-xs text-[var(--color-danger)] mt-1">{state.message}</p>
      )}
    </Row>
  );
}

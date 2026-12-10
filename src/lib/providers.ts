// The one list of providers the frontend knows, mirroring `REGISTRY` in
// src-tauri/src/providers.rs — providers.test.ts reads that file and fails
// when the two drift. Which key cards to show, which ids may be sent over
// IPC and which providers can summarise all derive from here.

import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { isLoopbackUrl } from "./loopback";

export const PROVIDERS = [
  { id: "openai", label: "OpenAI", keychain: true, summarize: true, chat: true, transcribe: true },
  { id: "anthropic", label: "Anthropic", keychain: true, summarize: true, chat: true, transcribe: false },
  { id: "copilot", label: "GitHub Copilot", keychain: false, summarize: true, chat: true, transcribe: false },
  { id: "deepgram", label: "Deepgram", keychain: true, summarize: false, chat: false, transcribe: true },
  { id: "groq", label: "Groq", keychain: true, summarize: false, chat: false, transcribe: true },
  { id: "local", label: "Local", keychain: false, summarize: true, chat: true, transcribe: true },
  { id: "custom", label: "Custom", keychain: true, summarize: true, chat: true, transcribe: true },
] as const;

type Spec = (typeof PROVIDERS)[number];

export type Provider = Spec["id"];
/** Providers whose credentials live in the Keychain. */
export type KeyProvider = Extract<Spec, { keychain: true }>["id"];
export type SummaryProvider = Extract<Spec, { summarize: true }>["id"];
export type ChatCapableProvider = Extract<Spec, { chat: true }>["id"];

export const SUMMARY_CAPABLE: readonly SummaryProvider[] = PROVIDERS.filter(
  (p): p is Extract<Spec, { summarize: true }> => p.summarize,
).map((p) => p.id);

export type TranscribeProvider = Extract<Spec, { transcribe: true }>["id"];
/** Keychain providers a stored key alone sets up. Custom also needs its
 *  endpoint's URL, and its key is optional, so it isn't one. */
export type KeyOnlyProvider = Exclude<KeyProvider, "custom">;
/** Key-only providers that can transcribe — the cloud STT picker's population. */
export type TranscribeKeyProvider = Extract<KeyOnlyProvider, TranscribeProvider>;

export const TRANSCRIBE_KEY_PROVIDERS: readonly TranscribeKeyProvider[] = PROVIDERS.filter(
  (p): p is Extract<Spec, { id: TranscribeKeyProvider }> => p.keychain && p.transcribe && p.id !== "custom",
).map((p) => p.id);

export const CHAT_CAPABLE: readonly ChatCapableProvider[] = PROVIDERS.filter(
  (p): p is Extract<Spec, { chat: true }> => p.chat,
).map((p) => p.id);

export const KEY_PROVIDERS: readonly KeyProvider[] = PROVIDERS.filter(
  (p): p is Extract<Spec, { keychain: true }> => p.keychain,
).map((p) => p.id);

export const KEY_ONLY_PROVIDERS: readonly KeyOnlyProvider[] = KEY_PROVIDERS.filter(
  (p): p is KeyOnlyProvider => p !== "custom",
);

export const LOCAL_LABEL = msg({ message: "Local", comment: "A provider: a model on this Mac or on a server you run" });
export const CUSTOM_LABEL = msg({ message: "Custom", comment: "A provider: a custom OpenAI-compatible endpoint" });

/** `label` stays English to match providers.rs; this is the displayed name. */
export function providerLabel(p: Provider): string {
  if (p === "local") return i18n._(LOCAL_LABEL);
  if (p === "custom") return i18n._(CUSTOM_LABEL);
  return PROVIDERS.find((s) => s.id === p)!.label;
}

export function isTranscribeKeyProvider(p: Provider): p is TranscribeKeyProvider {
  return (TRANSCRIBE_KEY_PROVIDERS as readonly Provider[]).includes(p);
}

export function isKeyProvider(p: Provider): p is KeyProvider {
  return (KEY_PROVIDERS as readonly Provider[]).includes(p);
}

/** What an organisation's `local_only` lets a provider reach. Mirrors
 *  `org_policy::local_only_rule`; providers.test.ts reads that file. */
export type LocalOnlyRule = "on_device_or_loopback" | "loopback" | "refused";

export const LOCAL_ONLY_RULE: Record<Provider, LocalOnlyRule> = {
  openai: "refused",
  anthropic: "refused",
  copilot: "refused",
  deepgram: "refused",
  groq: "refused",
  local: "on_device_or_loopback",
  custom: "loopback",
};

/** Mirrors `org_policy::allows_endpoint`. `baseUrl` null means the provider is
 *  reached without one: on-device Whisper for `local`. */
export function allowedUnderLocalOnly(p: Provider, baseUrl: string | null): boolean {
  switch (LOCAL_ONLY_RULE[p]) {
    case "on_device_or_loopback":
      return baseUrl === null || isLoopbackUrl(baseUrl);
    case "loopback":
      return baseUrl !== null && isLoopbackUrl(baseUrl);
    case "refused":
      return false;
  }
}

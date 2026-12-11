import { useEffect, useState } from "react";
import { create } from "zustand";
import { useLingui } from "@lingui/react/macro";
import { ipc } from "../../lib/ipc";
import type { KeyProvider } from "../../lib/providers";

export type { KeyProvider };

// Whether each provider has a key stored, as last read or written here, so
// every surface naming a provider agrees the moment one of them saves a key.
const useStoredKeys = create<{ has: Partial<Record<KeyProvider, boolean>> }>(() => ({ has: {} }));

function setStored(provider: KeyProvider, has: boolean) {
  useStoredKeys.setState((s) => ({ has: { ...s.has, [provider]: has } }));
}

/** Forgets what was read, for tests whose backends differ. */
export function resetStoredKeys() {
  useStoredKeys.setState({ has: {} });
}

/** Whether `provider` has a key stored; undefined until read, or while disabled. */
export function useKeyStored(provider: KeyProvider, { enabled = true }: { enabled?: boolean } = {}) {
  const has = useStoredKeys((s) => s.has[provider]);
  useEffect(() => {
    if (!enabled) return;
    ipc
      .getProviderKey(provider)
      .then((v) => setStored(provider, v !== null))
      .catch(() => {});
  }, [provider, enabled]);
  return enabled ? has : undefined;
}

// Shared per-provider API-key mechanics: stored-sentinel load, save, test.
// Presentation and commit semantics stay with the consumer — settings'
// ProviderKeyCard renders rows; the onboarding steps wrap `test()` to write
// their provider config when it passes (their "commit point"). The backend
// only ever reports a sentinel, never the key, so drafts are write-only.
export function useProviderKey(
  provider: KeyProvider,
  { enabled = true }: { enabled?: boolean } = {},
) {
  const { t } = useLingui();
  const hasKey = useKeyStored(provider, { enabled }) ?? false;
  const [draft, setDraft] = useState("");
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<
    null | { ok: true } | { ok: false; message: string }
  >(null);

  // A different Keychain slot: the draft and verdict were for the old one.
  // Disabled, no slot is read at all, since a read is a prompt on a fresh machine.
  useEffect(() => {
    setDraft("");
    setResult(null);
  }, [provider, enabled]);

  // Resolves with whether a key was stored.
  async function save(): Promise<boolean> {
    const key = draft.trim();
    if (!key) return false;
    try {
      await ipc.setProviderKey(provider, key);
      setDraft("");
      setStored(provider, true);
      setResult(null);
      return true;
    } catch (e) {
      setResult({ ok: false, message: String(e) });
      return false;
    }
  }

  // An empty key deletes the Keychain entry.
  async function remove() {
    try {
      await ipc.setProviderKey(provider, "");
      setDraft("");
      setStored(provider, false);
      setResult(null);
    } catch (e) {
      setResult({ ok: false, message: String(e) });
    }
  }

  // Resolves with the verdict so consumers can hang commit logic on a pass.
  async function test(): Promise<boolean> {
    setTesting(true);
    setResult(null);
    try {
      const r = await ipc.testProviderKey(provider);
      if (r.ok) {
        setResult({ ok: true });
        return true;
      }
      const status = r.status;
      setResult({
        ok: false,
        message: r.error ? `${status}: ${r.error}` : t`${status}: unknown error`,
      });

      return false;
    } catch (e) {
      setResult({ ok: false, message: String(e) });
      return false;
    } finally {
      setTesting(false);
    }
  }

  return { hasKey, draft, setDraft, testing, result, save, remove, test };
}

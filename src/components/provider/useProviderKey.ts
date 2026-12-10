import { useEffect, useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { ipc } from "../../lib/ipc";
import type { KeyProvider } from "../../lib/providers";

export type { KeyProvider };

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
  const [hasKey, setHasKey] = useState(false);
  const [draft, setDraft] = useState("");
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<
    null | { ok: true } | { ok: false; message: string }
  >(null);

  // Provider change = a different Keychain slot: reset the surface and
  // re-read the sentinel.
  // Disabled means the caller isn't showing this provider: don't open its
  // Keychain slot at all, since a read is a prompt on a fresh machine.
  useEffect(() => {
    let cancelled = false;
    setDraft("");
    setResult(null);
    setHasKey(false);
    if (!enabled) return;
    ipc
      .getProviderKey(provider)
      .then((v) => {
        if (!cancelled) setHasKey(v !== null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [provider, enabled]);

  // Resolves with whether a key was stored.
  async function save(): Promise<boolean> {
    const key = draft.trim();
    if (!key) return false;
    try {
      await ipc.setProviderKey(provider, key);
      setDraft("");
      setHasKey(true);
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
      setHasKey(false);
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

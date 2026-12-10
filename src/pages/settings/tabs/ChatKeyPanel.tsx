import { useCallback, useEffect, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { AlertTriangle } from "lucide-react";
import {
  cloudApi,
  formatSeatPrice,
  useCloudStore,
  type ChatKeyMeta,
  type CloudWorkspace,
} from "../../../lib/cloud";
import { ipc, type ChatUsage } from "../../../lib/ipc";
import { Btn } from "../components/Btn";
import { ChatKeyEntry } from "../../../components/ChatKeyEntry";
import { intlLocale } from "../../../lib/locale";

// Workspace chat activation (BYOK, issue #75). The body of the settings "Chat"
// section. Owner: masked key entry → server test-on-save → configured state
// (last-4, who/when) with Rotate + Remove (inline confirm — the Tauri webview
// blocks window.confirm). Member: read-only state, no entry, no actions. The key
// value is never persisted client-side — it lives only in the input until save,
// then is cleared; only metadata comes back.

// Best-effort "when set" — the server may send an RFC3339 string or an epoch
// number. Returns "" when it can't be parsed (the caller then omits the date).
function whenSet(raw: string | null): string {
  if (!raw) return "";
  const d = /^\d+$/.test(raw.trim())
    ? new Date(Number(raw) < 1e12 ? Number(raw) * 1000 : Number(raw))
    : new Date(raw);
  return isNaN(d.getTime()) ? "" : d.toLocaleDateString(intlLocale());
}

export function ChatKeyPanel({ ws }: { ws: CloudWorkspace }) {
  const { t } = useLingui();
  const members = useCloudStore((s) => s.members);
  const addon = useCloudStore((s) => s.status.chat_addon);
  const isOwner = ws.role === "owner";

  const [meta, setMeta] = useState<ChatKeyMeta | null>(null);
  const [usage, setUsage] = useState<ChatUsage | null>(null);
  const [loading, setLoading] = useState(true);
  const [rotating, setRotating] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // `cancelled` guards a fast A→B workspace switch: if A's fetch resolves after
  // B's effect ran, A's cleanup has flipped the flag and we drop A's writes so
  // B's panel never shows A's metadata (same discipline as ChatPanel).
  const load = useCallback(
    async (cancelled: () => boolean) => {
      setLoading(true);
      setError(null);
      try {
        // Usage tells BYOK (unmetered → null) apart from the managed add-on
        // (metered → numbers); the meta drives the BYOK state itself.
        const [m, u] = await Promise.all([
          cloudApi.chatKeyMeta(ws.id),
          ipc.chatUsage().catch(() => null),
        ]);
        if (cancelled()) return;
        setMeta(m);
        setUsage(u);
      } catch (e) {
        if (cancelled()) return;
        setError(String(e));
        setMeta({ configured: false, last4: null, setBy: null, setAt: null, keyHealth: null });
      } finally {
        if (!cancelled()) setLoading(false);
      }
    },
    [ws.id],
  );

  useEffect(() => {
    let cancelled = false;
    setRotating(false);
    setConfirmRemove(false);
    setNotice(null);
    void load(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [load]);

  const ownerMember = Object.values(members).find((m) => m.role === "owner");
  const ownerName = ownerMember ? ownerMember.name || ownerMember.email : t`the workspace owner`;
  const setter = meta?.setBy ? members[meta.setBy] : undefined;
  const setByName = setter ? setter.name || setter.email : ownerName;

  // Shared ChatKeyEntry reports the fresh metadata after a successful save /
  // rotate / keychain shortcut — flip to the configured state (BYOK is unmetered).
  function handleActivated(m: ChatKeyMeta) {
    setRotating(false);
    setMeta(m);
    setUsage(null);
    setNotice(t`Key saved and verified.`);
  }

  async function remove() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const m = await cloudApi.chatKeyRemove(ws.id);
      setMeta(m);
      setConfirmRemove(false);
      // Removing the key may fall back to the managed add-on (if active) — reload
      // usage so the state reflects it.
      setUsage(await ipc.chatUsage().catch(() => null));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  if (loading || !meta) {
    return (
      <div className="py-3.5 text-sm text-[var(--color-text-muted)]">
        <Trans>Loading…</Trans>
      </div>
    );
  }

  const degraded = meta.configured && meta.keyHealth != null && meta.keyHealth !== "ok";
  const last4 = meta.last4 ?? "••••";
  const setOn = whenSet(meta.setAt);
  const addonPrice = addon?.price_cents != null ? formatSeatPrice(addon.price_cents, addon.currency) : null;

  // Masked entry (owner only), shared with the chat activation pane (#76). The
  // Cancel button appears only in the rotate flow.
  const entry = (
    <ChatKeyEntry
      // Remount on workspace switch → destroy any typed draft synchronously (#76).
      key={ws.id}
      workspaceId={ws.id}
      onActivated={handleActivated}
      onCancel={rotating ? () => setRotating(false) : undefined}
    />
  );

  return (
    <div className="flex flex-col gap-3 py-3.5">
      <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
        <Trans>Chat over this workspace's shared meeting history.</Trans>
      </p>
      {meta.configured ? (
        <>
          <p className="text-sm">
            {isOwner ? t`Chat runs on this workspace's OpenAI key.` : t`Chat runs on ${setByName}'s workspace key.`}
          </p>
          <p className="text-xs text-[var(--color-text-muted)]">
            {!isOwner
              ? t`Key ending ${last4}`
              : setOn
                ? t`Key ending ${last4} · Set by ${setByName} on ${setOn}`
                : t`Key ending ${last4} · Set by ${setByName}`}
          </p>

          {degraded && (
            <div className="flex items-start gap-2 rounded-md bg-[var(--color-pill-hover)] px-3 py-2 text-xs text-[var(--color-status-warning)]">
              <AlertTriangle size={13} strokeWidth={1.7} className="mt-px shrink-0" aria-hidden="true" />
              <span>
                <Trans>Workspace key failing — semantic search degraded.</Trans>{" "}
                {isOwner ? t`Re-enter the key to fix it.` : t`Ask ${ownerName} to re-enter it.`}
              </span>
            </div>
          )}

          {isOwner &&
            (rotating ? (
              entry
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Btn onClick={() => { setRotating(true); setNotice(null); }} disabled={busy}>
                  <Trans>Rotate key</Trans>
                </Btn>
                {!confirmRemove ? (
                  <Btn onClick={() => setConfirmRemove(true)} disabled={busy}>
                    <Trans>Remove</Trans>
                  </Btn>
                ) : (
                  <>
                    <span className="text-xs text-[var(--color-text-muted)]">
                      <Trans>Remove the workspace key?</Trans>
                    </span>
                    <button
                      onClick={remove}
                      disabled={busy}
                      className="px-3 py-2 rounded-md text-sm border border-[var(--color-danger)] disabled:opacity-50 transition-opacity hover:opacity-90"
                      style={{ background: "var(--color-danger)", color: "#fff" }}
                    >
                      <Trans>Remove key</Trans>
                    </button>
                    <Btn onClick={() => setConfirmRemove(false)} disabled={busy}>
                      <Trans>Cancel</Trans>
                    </Btn>
                  </>
                )}
              </div>
            ))}
        </>
      ) : usage ? (
        <>
          <p className="text-sm">
            <Trans>Chat runs on Humla's managed key.</Trans>
          </p>
          <p className="text-xs text-[var(--color-text-muted)]">
            <Trans>
              {usage.used}/{usage.cap} turns this period.
            </Trans>
          </p>
          {isOwner ? (
            <>
              <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                <Trans>Use your own OpenAI key instead to make chat free and unmetered.</Trans>
              </p>
              {entry}
            </>
          ) : null}
        </>
      ) : (
        <>
          <p className="text-sm">
            {isOwner ? t`Workspace chat isn't activated for this workspace yet.` : t`Workspace chat isn't activated yet.`}
          </p>
          {isOwner ? (
            <>
              {entry}
              {addon?.available && (
                <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                  {addonPrice
                    ? t`Prefer not to manage a key? The managed add-on (${addonPrice}/mo) runs chat on Humla's key — see Billing above.`
                    : t`Prefer not to manage a key? The managed add-on runs chat on Humla's key — see Billing above.`}
                </p>
              )}
            </>
          ) : (
            <p className="text-xs text-[var(--color-text-muted)]">
              <Trans>Ask {ownerName} to turn it on.</Trans>
            </p>
          )}
        </>
      )}

      {notice && <p className="text-xs text-[var(--color-success)]">{notice}</p>}
      {error && <p className="text-xs text-[var(--color-danger)] break-words">{error}</p>}
    </div>
  );
}

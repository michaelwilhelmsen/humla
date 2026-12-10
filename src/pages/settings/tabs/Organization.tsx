import { useCallback, useEffect, useRef, useState } from "react";
import { plural, t } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { LogOut, ShieldCheck, Trash2, UserPlus } from "lucide-react";
import { open as openExternal } from "@tauri-apps/plugin-shell";
import {
  cloudApi,
  cloudError,
  formatSeatPrice,
  roleColorVar,
  roleLabel,
  useCloudStore,
  type CloudMember,
  type CloudRole,
  type CloudWorkspace,
  type PendingInvite,
} from "../../../lib/cloud";
import { useOrgWorkspaces } from "../../../lib/orgPolicy";
import { useNotesStore } from "../../../lib/store";
import { Row, Section } from "../components/Section";
import { Btn } from "../components/Btn";
import { Select } from "../../../components/ui/Select";
import { ValuePill } from "../components/ValuePill";
import { Toggle } from "../components/Toggle";
import { ChatKeyPanel } from "./ChatKeyPanel";
import { NewWorkspaceModal } from "../../../components/NewWorkspaceModal";
import { hasLiveSubscription } from "../../../lib/billing";

const inputCls =
  "flex-1 min-w-0 text-sm px-3 py-2 rounded-md border border-[var(--color-line-visible)] bg-[var(--color-surface)] focus:border-[var(--color-text-muted)] transition-colors";

function RolePill({ role }: { role: CloudRole }) {
  return (
    <span
      className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border"
      style={{ color: roleColorVar(role), borderColor: "var(--color-line)" }}
    >
      {roleLabel(role)}
    </span>
  );
}

/** Who has two-factor authentication, by member id; null while loading. */
type TwoFactorRoster = Record<string, boolean> | "failed" | null;

function TwoFactorBadge({ on }: { on: boolean }) {
  const { t } = useLingui();
  return on ? (
    <span
      className="shrink-0 inline-flex items-center gap-1 text-xs"
      style={{ color: "var(--color-success)" }}
      title={t`Signs in with two-factor authentication`}
    >
      <ShieldCheck size={12} strokeWidth={1.8} />
      <Trans comment="Badge: this member uses two-factor authentication">2FA</Trans>
    </span>
  ) : (
    <span
      className="shrink-0 text-xs text-[var(--color-text-muted)]"
      title={t`Hasn't set up two-factor authentication`}
    >
      <Trans comment="Badge: this member has no two-factor authentication">No 2FA</Trans>
    </span>
  );
}

/** What requiring two-factor authentication would do, or does. */
function requireDescription(
  required: boolean,
  youHaveIt: boolean,
  members: CloudMember[],
  hasTwoFactor: TwoFactorRoster,
): string {
  if (required) {
    return t`Members sign in with an authenticator code to open this workspace. Anyone without it can't until they set it up.`;
  }
  if (!youHaveIt) {
    return t`Turn on two-factor authentication for your own account first, under Two-factor authentication above.`;
  }
  if (hasTwoFactor === "failed") {
    return t`Only members with two-factor authentication can open this workspace. Couldn't check which members have it.`;
  }
  const without = hasTwoFactor ? members.filter((m) => hasTwoFactor[m.id] === false).length : 0;
  if (without === 0) return t`Only members with two-factor authentication can open this workspace.`;
  return t`${plural(without, {
    one: "Only members with two-factor authentication can open this workspace. # member doesn't have it yet and would lose access until they set it up.",
    other:
      "Only members with two-factor authentication can open this workspace. # members don't have it yet and would lose access until they set it up.",
  })}`;
}

/** A formatted price per month. */
function perMonth(price: string): string {
  return t`${price}/mo`;
}

function planMeta(status: CloudWorkspace["plan_status"]): { label: string; color: string } {
  switch (status) {
    case "trialing":
      return { label: t`Free trial`, color: "var(--color-success)" };
    case "active":
      return { label: t({ message: "Active", comment: "A workspace's plan status" }), color: "var(--color-success)" };
    case "past_due":
      return { label: t`Payment past due`, color: "var(--color-warning)" };
    case "canceled":
      return { label: t({ message: "Canceled", comment: "A workspace's plan status" }), color: "var(--color-danger)" };
    default:
      return { label: t`Not subscribed`, color: "var(--color-text-muted)" };
  }
}

// Per-workspace billing (shown only when the server enforces billing). The owner
// starts a 14-day trial / manages the subscription via Stripe (opened in the
// browser); everyone else sees the status. The server is the source of truth, so
// this is a thin control surface — status comes from the workspace's plan_status.
function BillingPanel({
  ws,
  seatPriceCents,
  seatCurrency,
  onChanged,
}: {
  ws: CloudWorkspace;
  seatPriceCents?: number | null;
  seatCurrency?: string | null;
  onChanged: () => void;
}) {
  const { t } = useLingui();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const isOwner = ws.role === "owner";
  const active = ws.plan_status === "active" || ws.plan_status === "trialing";
  // A past-due subscription still exists on Stripe — we must NOT offer checkout
  // (that creates a second subscription → double billing). The owner fixes the
  // failed payment through the same Customer Portal as "Manage billing".
  const pastDue = ws.plan_status === "past_due";
  // The server grants the 14-day trial only to workspaces that never had a
  // subscription (humla-cloud billing.pb.js) — mirror that so the CTA never
  // promises a trial that checkout won't include.
  const firstSub = ws.plan_status === "none";
  const meta = planMeta(ws.plan_status);
  // Seat/price rows show only for a workspace with a real subscription (the
  // seat count is meaningless otherwise). "past_due" is included so an owner
  // fixing payment still sees what they're being billed for.
  const seats = typeof ws.seats === "number" && ws.seats > 0 ? ws.seats : null;
  const seatsBilled = hasLiveSubscription(ws);

  async function go(kind: "checkout" | "portal") {
    setBusy(true);
    setErr(null);
    try {
      const url =
        kind === "checkout"
          ? await cloudApi.billingCheckout(ws.id, "settings_organization")
          : await cloudApi.billingPortal(ws.id);
      await openExternal(url);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 py-3.5">
      <div className="flex items-center justify-between gap-6">
        <div className="text-sm">
          <Trans>Plan</Trans>
        </div>
        <ValuePill color={meta.color}>{meta.label}</ValuePill>
      </div>
      {seats != null && seatsBilled && (
        <>
          <div className="flex items-center justify-between gap-6">
            <div className="text-sm">
              <Trans>Seats</Trans>
            </div>
            <ValuePill>{seats}</ValuePill>
          </div>
          {typeof seatPriceCents === "number" && (
            <>
              <div className="flex items-center justify-between gap-6">
                <div className="text-sm">
                  <Trans>Per seat</Trans>
                </div>
                <ValuePill>{perMonth(formatSeatPrice(seatPriceCents, seatCurrency))}</ValuePill>
              </div>
              <div className="flex items-center justify-between gap-6">
                <div className="text-sm">
                  <Trans>Total</Trans>
                </div>
                <ValuePill>{perMonth(formatSeatPrice(seatPriceCents * seats, seatCurrency))}</ValuePill>
              </div>
            </>
          )}
          <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
            <Trans>Each member is a seat. Changes are prorated.</Trans>
          </p>
        </>
      )}
      {pastDue ? (
        <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
          <Trans>A payment for this workspace didn't go through.</Trans>{" "}
          {isOwner
            ? t`Update your payment method to keep syncing and editing active for everyone in it.`
            : t`Ask the workspace owner to update the payment method.`}
        </p>
      ) : (
        !active && (
          <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
            <Trans>This workspace is read-only until it has an active subscription.</Trans>{" "}
            {isOwner
              ? firstSub
                ? t`Start a 14-day free trial to unlock syncing and editing for everyone in it.`
                : t`Subscribe to unlock syncing and editing for everyone in it.`
              : t`Ask the workspace owner to subscribe.`}
          </p>
        )
      )}
      {isOwner && (
        <div className="flex items-center gap-2">
          {active ? (
            <Btn onClick={() => go("portal")} disabled={busy}>
              {busy ? t`Opening…` : t`Manage billing`}
            </Btn>
          ) : pastDue ? (
            <Btn onClick={() => go("portal")} disabled={busy}>
              {busy ? t`Opening…` : t`Fix payment`}
            </Btn>
          ) : (
            <Btn onClick={() => go("checkout")} disabled={busy}>
              {busy ? t`Opening…` : firstSub ? t`Start 14-day free trial` : t`Subscribe`}
            </Btn>
          )}
          <Btn onClick={onChanged} disabled={busy}>
            <Trans>Refresh</Trans>
          </Btn>
        </div>
      )}
      {err && <p className="text-xs text-[var(--color-danger)] break-all">{err}</p>}
      <p className="text-[11px] text-[var(--color-text-muted)]">
        <Trans>Opens Stripe in your browser.</Trans>
      </p>
    </div>
  );
}

/** Workspaces the signed-in user owns with a live Stripe subscription: the
 *  ones the Customer Portal can manage or cancel. The rest subscribe from
 *  inside the workspace. */
export function ownedSubscriptions(workspaces: CloudWorkspace[]): CloudWorkspace[] {
  return workspaces.filter((w) => w.role === "owner" && hasLiveSubscription(w));
}

// Billing while no workspace is open. An owner who tried Cloud and went back to
// Personal still has to be able to manage or cancel the subscription without
// first switching into the workspace (the full BillingPanel only renders for
// the open one). Portal only, never Checkout: every row here has a live
// subscription, and a second Checkout would bill the owner twice.
function OwnedBillingSection({ workspaces }: { workspaces: CloudWorkspace[] }) {
  const { t } = useLingui();
  const refreshCloud = useCloudStore((s) => s.refresh);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [err, setErr] = useState<{ id: string; message: string } | null>(null);

  async function openPortal(id: string) {
    setBusyId(id);
    setErr(null);
    try {
      await openExternal(await cloudApi.billingPortal(id));
    } catch (e) {
      setErr({ id, message: String(e) });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Section title={t`Billing`}>
      {workspaces.map((w) => {
        const meta = planMeta(w.plan_status);
        const pastDue = w.plan_status === "past_due";
        const action = pastDue ? t`Fix payment` : t`Manage billing`;
        const opening = busyId === w.id;
        const name = w.name;
        return (
          <div key={w.id} className="flex flex-col gap-2 py-3.5">
            <div className="flex items-center justify-between gap-6">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-sm truncate">{w.name}</span>
                <ValuePill color={meta.color}>{meta.label}</ValuePill>
              </div>
              <Btn
                onClick={() => openPortal(w.id)}
                disabled={busyId !== null}
                aria-label={
                  opening
                    ? t`Opening billing for ${name}`
                    : pastDue
                      ? t`Fix payment for ${name}`
                      : t`Manage billing for ${name}`
                }
              >
                {opening ? t`Opening…` : action}
              </Btn>
            </div>
            {err?.id === w.id && (
              <p className="text-xs text-[var(--color-danger)] break-all">{err.message}</p>
            )}
          </div>
        );
      })}
      <div className="flex items-center justify-between gap-6 py-3.5">
        <p className="text-[11px] text-[var(--color-text-muted)]">
          <Trans>Opens Stripe in your browser, where you can change or cancel the subscription.</Trans>
        </p>
        <Btn onClick={() => void refreshCloud()} disabled={busyId !== null}>
          <Trans>Refresh</Trans>
        </Btn>
      </div>
    </Section>
  );
}

export function OrganizationTab() {
  const { t } = useLingui();
  const status = useCloudStore((s) => s.status);
  const refreshCloud = useCloudStore((s) => s.refresh);
  const refreshNotes = useNotesStore((s) => s.refresh);

  const ws = status.current_workspace;
  const canManage = ws?.role === "owner" || ws?.role === "admin";
  const twoFactor = status.two_factor;
  const manageTwoFactor = canManage && !!twoFactor?.available;

  const [members, setMembers] = useState<CloudMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [addEmail, setAddEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [creatingOpen, setCreatingOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [transferTo, setTransferTo] = useState("");
  const [confirmTransfer, setConfirmTransfer] = useState(false);
  // Who has two-factor authentication, by member id: what an owner or admin
  // needs to see before requiring it.
  const [hasTwoFactor, setHasTwoFactor] = useState<TwoFactorRoster>(null);
  const orgWorkspaces = useOrgWorkspaces();
  const showPending = canManage && !!ws && orgWorkspaces.includes(ws.id);
  const [pending, setPending] = useState<PendingInvite[]>([]);
  // Only the latest load lands, so the list is always the department shown.
  const pendingLoad = useRef(0);

  // Reseed the rename field and reset the danger confirms whenever the active
  // workspace (or its name, after a rename) changes.
  useEffect(() => {
    setNameDraft(ws?.name ?? "");
    setConfirmDelete(false);
    setConfirmLeave(false);
    setTransferTo("");
    setConfirmTransfer(false);
  }, [ws?.id, ws?.name]);

  const loadMembers = useCallback(async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      setMembers(await cloudApi.workspaceMembers(id));
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (ws?.id) loadMembers(ws.id);
    else setMembers([]);
  }, [ws?.id, loadMembers]);

  // Best-effort: an older server, or one that won't show them, lists none.
  const loadPending = useCallback(async (id: string) => {
    const load = ++pendingLoad.current;
    const list = await cloudApi.pendingInvites(id).catch(() => []);
    if (load === pendingLoad.current) setPending(list);
  }, []);

  useEffect(() => {
    pendingLoad.current++;
    setPending([]);
    if (ws?.id && showPending) void loadPending(ws.id);
  }, [ws?.id, showPending, loadPending]);

  useEffect(() => {
    setHasTwoFactor(null);
    if (!ws?.id || !manageTwoFactor) return;
    let cancelled = false;
    cloudApi
      .twoFactorMembers(ws.id)
      .then((map) => !cancelled && setHasTwoFactor(map))
      .catch(() => !cancelled && setHasTwoFactor("failed"));
    return () => {
      cancelled = true;
    };
  }, [ws?.id, manageTwoFactor]);

  // Signed out: nothing to manage. The sign-in UI renders directly above in
  // the same Account section (post-merge), so no pointer stub is needed.
  if (!status.logged_in) {
    return null;
  }

  // No active workspace -----------------------------------------------------
  if (!ws) {
    const lockedName = status.locked_current_workspace?.name ?? null;
    const billable = status.billing_enabled ? ownedSubscriptions(status.workspaces) : [];
    return (
      <>
        <Section title={t`Workspace`}>
          <p className="text-sm text-[var(--color-text-muted)] py-3.5">
            {lockedName !== null
              ? t`${lockedName} requires two-factor authentication before you can open it. Turn it on under Two-factor authentication, above.`
              : t`You're in Personal (local-only). Create a workspace, or pick one in the sidebar.`}
          </p>
          {status.workspaces.length > 0 && (
            <Row label={t`Your workspaces`}>
              <div className="flex flex-col gap-1">
                {status.workspaces.map((w) => (
                  <button
                    key={w.id}
                    onClick={async () => {
                      await cloudApi.selectWorkspace(w.id);
                      await refreshCloud();
                      await refreshNotes();
                    }}
                    className="flex items-center gap-2 px-3 py-2 rounded-md text-sm text-left border border-[var(--color-line)] hover:border-[var(--color-text-muted)] transition-colors"
                  >
                    <span className="flex-1 truncate">{w.name}</span>
                    <RolePill role={w.role} />
                  </button>
                ))}
              </div>
            </Row>
          )}
          {/* One create flow, not two: this used to be a second bare name input
              (the switcher had the other), and both left the new workspace
              read-only with no hint of what to do next. */}
          <Row label={t`Team workspace`}>
            <Btn onClick={() => setCreatingOpen(true)}>
              <Trans>Create team workspace…</Trans>
            </Btn>
          </Row>
          <NewWorkspaceModal open={creatingOpen} onClose={() => setCreatingOpen(false)} />
        </Section>
        {billable.length > 0 && <OwnedBillingSection workspaces={billable} />}
      </>
    );
  }

  // Active workspace → membership management --------------------------------
  async function addMember() {
    const email = addEmail.trim();
    if (!email || !ws) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const status = await cloudApi.inviteMember(ws.id, email);
      setAddEmail("");
      setNotice(
        status === "pending"
          ? t`Invite sent. They join when they accept.`
          : status === "invited"
            ? t`Invitation emailed to ${email} — they'll join automatically when they sign up and verify their email.`
            : t`Added ${email} to the workspace — they've been notified by email.`,
      );
      await loadMembers(ws.id);
      if (showPending) await loadPending(ws.id);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function withdraw(inviteId: string) {
    if (!ws) return;
    setBusy(true);
    setError(null);
    try {
      await cloudApi.withdrawInvite(inviteId);
      await loadPending(ws.id);
    } catch (e) {
      setError(cloudError(e).message);
    } finally {
      setBusy(false);
    }
  }

  async function changeRole(userId: string, role: CloudRole) {
    if (!ws) return;
    setBusy(true);
    try {
      await cloudApi.setMemberRole(ws.id, userId, role);
      await loadMembers(ws.id);
    } finally {
      setBusy(false);
    }
  }

  async function remove(userId: string) {
    if (!ws) return;
    setBusy(true);
    try {
      await cloudApi.removeMember(ws.id, userId);
      await loadMembers(ws.id);
    } finally {
      setBusy(false);
    }
  }

  async function setRequireTwoFactor(require: boolean) {
    if (!ws) return;
    setBusy(true);
    setError(null);
    try {
      await cloudApi.setWorkspaceRequire2fa(ws.id, require);
      await refreshCloud();
    } catch (e) {
      setError(cloudError(e).message);
    } finally {
      setBusy(false);
    }
  }

  async function rename() {
    if (!ws) return;
    const name = nameDraft.trim();
    if (!name || name === ws.name) return;
    setBusy(true);
    setError(null);
    try {
      await cloudApi.renameWorkspace(ws.id, name);
      await refreshCloud();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function transferOwnership() {
    if (!ws || !transferTo) return;
    setBusy(true);
    setError(null);
    try {
      await cloudApi.transferWorkspace(ws.id, transferTo);
      setTransferTo("");
      setConfirmTransfer(false);
      // Roles changed (owner → admin for us), so refresh status + roster.
      await refreshCloud();
      await loadMembers(ws.id);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function deleteWorkspace() {
    if (!ws) return;
    setBusy(true);
    setError(null);
    try {
      await cloudApi.deleteWorkspace(ws.id);
      setConfirmDelete(false);
      await refreshCloud();
      await refreshNotes();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function leaveWorkspace() {
    if (!ws) return;
    setBusy(true);
    setError(null);
    try {
      await cloudApi.leaveWorkspace(ws.id);
      setConfirmLeave(false);
      await refreshCloud();
      await refreshNotes();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const memberCount = members.length;
  const wsName = ws.name;
  return (
    <>
      <Section title={t`Workspace`}>
        <Row label={t`Name`}>
          {canManage ? (
            <div className="flex gap-2">
              <input
                className={inputCls}
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && rename()}
                placeholder={t`Workspace name`}
              />
              <Btn
                onClick={rename}
                disabled={busy || !nameDraft.trim() || nameDraft.trim() === ws.name}
              >
                <Trans>Save</Trans>
              </Btn>
            </div>
          ) : (
            <div className="text-sm">{ws.name}</div>
          )}
        </Row>
        <Row
          label={t`Your role`}
          description={
            ws.role === "owner"
              ? t`Full control, including billing and deletion.`
              : ws.role === "admin"
              ? t`Can manage members and settings.`
              : t`Can create and edit notes.`
          }
          control={<RolePill role={ws.role} />}
        />
        {manageTwoFactor && (
          <Row
            label={t`Require two-factor authentication`}
            description={requireDescription(ws.require_2fa ?? false, twoFactor.enabled, members, hasTwoFactor)}
            control={
              <Toggle
                label={t`Require two-factor authentication`}
                checked={ws.require_2fa ?? false}
                disabled={busy || (!twoFactor.enabled && !ws.require_2fa)}
                onChange={setRequireTwoFactor}
              />
            }
          />
        )}
      </Section>

      {status.billing_enabled && ws && (
        <Section title={t`Billing`}>
          <BillingPanel
            ws={ws}
            seatPriceCents={status.seat_price_cents}
            seatCurrency={status.seat_currency}
            onChanged={refreshCloud}
          />
        </Section>
      )}

      <Section title={t`Workspace chat`}>
        <ChatKeyPanel ws={ws} />
      </Section>

      <Section title={memberCount ? t`Members · ${memberCount}` : t`Members`}>
        {loading && (
          <div className="text-sm text-[var(--color-text-muted)] py-3.5">
            <Trans>Loading…</Trans>
          </div>
        )}
        {error && <div className="text-xs text-[var(--color-danger)] py-3.5">{error}</div>}

        <div className="flex flex-col gap-1 py-3.5">
          {members.map((m) => (
            <div
              key={m.id}
              className="flex items-center gap-3 px-3 py-2 rounded-md border border-[var(--color-line)]"
            >
              <div className="shrink-0 grid place-items-center w-8 h-8 rounded-full bg-[var(--color-pill-hover)] text-[var(--color-text-muted)] text-xs uppercase">
                {(m.name || m.email).slice(0, 1)}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm truncate">{m.name || m.email}</div>
                {m.name && <div className="text-xs text-[var(--color-text-muted)] truncate">{m.email}</div>}
              </div>
              {hasTwoFactor && hasTwoFactor !== "failed" && m.id in hasTwoFactor && (
                <TwoFactorBadge on={hasTwoFactor[m.id]} />
              )}
              {canManage && m.role !== "owner" ? (
                // Non-growing slot so the name/email block (flex-1 min-w-0)
                // keeps its space; the popover Select trigger sizes to content.
                <div className="shrink-0">
                  <Select
                    value={m.role}
                    onChange={(v) => changeRole(m.id, v as CloudRole)}
                    options={[
                      { value: "viewer", label: roleLabel("viewer") },
                      { value: "member", label: roleLabel("member") },
                      // Only the owner can grant admin (the server reverts an
                      // admin's change to the admins set). Keep the option visible
                      // when the member already is an admin so it displays.
                      ...(ws?.role === "owner" || m.role === "admin"
                        ? [{ value: "admin", label: roleLabel("admin") }]
                        : []),
                    ]}
                  />
                </div>
              ) : (
                <RolePill role={m.role} />
              )}
              {canManage && m.role !== "owner" && (
                <button
                  onClick={() => remove(m.id)}
                  disabled={busy}
                  aria-label={t`Remove member`}
                  title={t`Remove from workspace`}
                  className="shrink-0 p-1.5 rounded text-[var(--color-text-muted)] hover:text-[var(--color-danger)] hover:bg-[var(--color-pill-hover)] transition-colors"
                >
                  <Trash2 size={14} strokeWidth={1.5} />
                </button>
              )}
            </div>
          ))}
        </div>

        {pending.length > 0 && (
          <Row label={t`Invited`}>
            <div className="flex flex-col gap-1">
              {pending.map((p) => {
                const inviter = p.invited_by_name;
                return (
                <div
                  key={p.id}
                  className="flex items-center gap-3 px-3 py-2 rounded-md border border-[var(--color-line)]"
                >
                  <div className="flex-1 min-w-0">
                    <div className="text-sm truncate">{p.email}</div>
                    {p.invited_by_name && (
                      <div className="text-xs text-[var(--color-text-muted)] truncate">
                        <Trans>Invited by {inviter}</Trans>
                      </div>
                    )}
                  </div>
                  <Btn onClick={() => withdraw(p.id)} disabled={busy}>
                    <Trans>Withdraw</Trans>
                  </Btn>
                </div>
                );
              })}
            </div>
          </Row>
        )}

        {canManage && (
          <Row label={t`Add member by email`}>
            <div className="flex gap-2">
              <input
                className={inputCls}
                type="email"
                value={addEmail}
                onChange={(e) => setAddEmail(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addMember()}
                placeholder="teammate@example.com"
              />
              <Btn onClick={addMember} disabled={busy || !addEmail.trim()}>
                <span className="inline-flex items-center gap-1.5">
                  <UserPlus size={14} strokeWidth={1.5} /> <Trans>Invite</Trans>
                </span>
              </Btn>
            </div>
            {notice && <p className="text-xs text-[var(--color-success)] mt-2">{notice}</p>}
            <p className="text-xs text-[var(--color-text-muted)] mt-2">
              <Trans>Everyone gets an email. New people join when they sign up with this address.</Trans>
            </p>
          </Row>
        )}
      </Section>

      {ws.role === "owner" && members.some((m) => m.id !== status.user?.id) && (
        <Section title={t`Ownership`}>
          <Row label={t`Transfer ownership`}>
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={transferTo}
                  onChange={(v) => {
                    setTransferTo(v);
                    setConfirmTransfer(false);
                  }}
                  options={[
                    { value: "", label: t`Choose a member…` },
                    ...members
                      .filter((m) => m.id !== status.user?.id)
                      .map((m) => ({ value: m.id, label: m.name || m.email })),
                  ]}
                />
                {!confirmTransfer ? (
                  <Btn onClick={() => setConfirmTransfer(true)} disabled={busy || !transferTo}>
                    <Trans>Transfer</Trans>
                  </Btn>
                ) : (
                  <>
                    <button
                      onClick={transferOwnership}
                      disabled={busy}
                      className="px-3 py-2 rounded-md text-sm border border-[var(--color-danger)] disabled:opacity-50 transition-opacity hover:opacity-90"
                      style={{ background: "var(--color-danger)", color: "#fff" }}
                    >
                      <Trans>Confirm transfer</Trans>
                    </button>
                    <Btn onClick={() => setConfirmTransfer(false)} disabled={busy}>
                      <Trans>Cancel</Trans>
                    </Btn>
                  </>
                )}
              </div>
              <p className="text-xs text-[var(--color-text-muted)]">
                <Trans>You stay on as an admin.</Trans>
              </p>
            </div>
          </Row>
        </Section>
      )}

      {ws.role === "owner" && (
        <Section title={t`Danger zone`}>
          <Row label={t`Delete workspace`}>
            <div className="flex flex-col gap-2">
              {!confirmDelete ? (
                <button
                  onClick={() => setConfirmDelete(true)}
                  disabled={busy}
                  className="self-start px-3 py-2 rounded-md text-sm border border-[var(--color-danger)] text-[var(--color-danger)] hover:bg-[var(--color-pill-hover)] disabled:opacity-50 transition-colors"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Trash2 size={14} strokeWidth={1.5} /> <Trans>Delete workspace</Trans>
                  </span>
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-[var(--color-text-muted)]">
                    <Trans>Delete “{wsName}” for everyone?</Trans>
                  </span>
                  <button
                    onClick={deleteWorkspace}
                    disabled={busy}
                    className="px-3 py-2 rounded-md text-sm border border-[var(--color-danger)] disabled:opacity-50 transition-opacity hover:opacity-90"
                    style={{ background: "var(--color-danger)", color: "#fff" }}
                  >
                    <Trans>Delete permanently</Trans>
                  </button>
                  <Btn onClick={() => setConfirmDelete(false)} disabled={busy}>
                    <Trans>Cancel</Trans>
                  </Btn>
                </div>
              )}
              <p className="text-xs text-[var(--color-text-muted)]">
                <Trans>
                  Removes the workspace and its notes, folders and prompts from the server for all
                  members. Your local copies stay on this device.
                </Trans>
              </p>
            </div>
          </Row>
        </Section>
      )}

      {ws.role !== "owner" && (
        <Section title={t`Danger zone`}>
          <Row label={t`Leave workspace`}>
            <div className="flex flex-col gap-2">
              {!confirmLeave ? (
                <button
                  onClick={() => setConfirmLeave(true)}
                  disabled={busy}
                  className="self-start px-3 py-2 rounded-md text-sm border border-[var(--color-danger)] text-[var(--color-danger)] hover:bg-[var(--color-pill-hover)] disabled:opacity-50 transition-colors"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <LogOut size={14} strokeWidth={1.5} /> <Trans>Leave workspace</Trans>
                  </span>
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-[var(--color-text-muted)]">
                    <Trans>Leave “{wsName}”?</Trans>
                  </span>
                  <button
                    onClick={leaveWorkspace}
                    disabled={busy}
                    className="px-3 py-2 rounded-md text-sm border border-[var(--color-danger)] disabled:opacity-50 transition-opacity hover:opacity-90"
                    style={{ background: "var(--color-danger)", color: "#fff" }}
                  >
                    <Trans>Leave</Trans>
                  </button>
                  <Btn onClick={() => setConfirmLeave(false)} disabled={busy}>
                    <Trans>Cancel</Trans>
                  </Btn>
                </div>
              )}
              <p className="text-xs text-[var(--color-text-muted)]">
                <Trans>You lose access to its shared notes. Your local copies stay.</Trans>
              </p>
            </div>
          </Row>
        </Section>
      )}
    </>
  );
}

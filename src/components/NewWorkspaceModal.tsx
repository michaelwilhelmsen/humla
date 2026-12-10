import { Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  Cloud,
  ExternalLink,
  Mail,
  MessageCircle,
  RefreshCw,
  Users,
} from "lucide-react";
import {
  HUMLA_CLOUD_URL,
  cloudApi,
  formatSeatPrice,
  useCloudStore,
  type CloudWorkspace,
} from "../lib/cloud";
import { billingCta, planIsLive, useCheckout } from "../lib/billing";
import type { CheckoutSource } from "../lib/cloud";
import { useNotesStore } from "../lib/store";
import { useCloudSignIn } from "../lib/useCloudSignIn";
import { TwoFactorCodeForm } from "./TwoFactorCodeForm";
import { MicrosoftSignIn } from "./MicrosoftSignIn";
import { Modal } from "../pages/settings/components/Modal";

// Creating a workspace, end to end, in one sheet.
//
// It replaces a bare text input that lived inside the workspace dropdown and
// committed on blur. The problem with that input was never its looks: a
// workspace is born `plan_status: "none"`, which is READ-ONLY, so naming one
// dropped the user straight into a note wearing a "this workspace needs an
// active subscription" banner — a dead end reached by taking exactly the action
// the app offered. The fix is for the flow that creates a workspace to be the
// same flow that makes it work, which means this sheet has to carry sign-in,
// pricing, checkout and the first invite.
//
// The stage is DERIVED from cloud status, never stored as a step index. Every
// stage's exit condition is a fact on the server (configured → logged in →
// workspace exists → plan live), so a user who completes a step out of band —
// signs in elsewhere, pays in a browser tab, gets a webhook late — lands in the
// right place instead of on a wizard step that no longer applies.

type Stage = "connect" | "auth" | "name" | "trial" | "invite";

type Props = {
  open: boolean;
  onClose: () => void;
  /**
   * Work on an EXISTING workspace instead of creating one — the read-only
   * banner's "Start free trial" passes the stranded workspace here, so the
   * banner resolves itself rather than pointing at Settings. Naming is skipped;
   * the sheet opens on whatever that workspace still needs.
   */
  workspaceId?: string | null;
  /**
   * Which surface opened the sheet, for trial-start attribution. Defaults to
   * the sheet's own job — creating a workspace — so the switcher and the
   * Organization pane's "New workspace" need say nothing; the read-only
   * banner passes its own, because a stranded workspace being rescued from a
   * note is a different funnel than one being born here.
   */
  source?: CheckoutSource;
};

const inputCls =
  "w-full text-sm px-3 py-2 rounded-md border border-[var(--color-line-visible)] bg-[var(--color-surface)] focus:border-[var(--color-text-muted)] outline-none transition-colors";

// ── chrome ───────────────────────────────────────────────────────────────────

/**
 * The workspace this stage is acting on. `justCreated` is the sheet's own doing,
 * so only then may this say "created" — entered from a note's read-only banner
 * the workspace has been around for a while, and claiming otherwise is a lie
 * about what just happened.
 */
function WorkspaceRow({
  ws,
  justCreated,
  note,
}: {
  ws: CloudWorkspace;
  justCreated: boolean;
  note?: string;
}) {
  return (
    <div className="flex items-center gap-2">
      {justCreated ? (
        <span className="grid place-items-center w-5 h-5 rounded-full shrink-0 bg-[var(--color-success)] text-white">
          <Check size={12} strokeWidth={3} />
        </span>
      ) : (
        <span className="grid place-items-center w-5 h-5 rounded shrink-0 bg-[var(--color-pill-hover)] text-[var(--color-text-muted)]">
          <Users size={12} strokeWidth={1.7} />
        </span>
      )}
      <span className="text-sm font-medium truncate">{ws.name}</span>
      {note && <span className="text-xs text-[var(--color-text-muted)]">{note}</span>}
    </div>
  );
}

function Head({ title, blurb }: { title: string; blurb?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      {blurb && (
        <p className="text-sm leading-relaxed text-[var(--color-text-muted)]">{blurb}</p>
      )}
    </div>
  );
}

function Footer({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-6 py-4 border-t border-[var(--color-line)]">
      {children}
    </div>
  );
}

function Body({ children }: { children: React.ReactNode }) {
  return <div className="px-6 py-5 flex flex-col gap-4">{children}</div>;
}

function Err({ children }: { children: string | null }) {
  if (!children) return null;
  return <p className="text-xs text-[var(--color-danger)] break-words">{children}</p>;
}

/**
 * What a workspace is for, and what it costs. The three lines are the three
 * things that stop working in Personal mode, in the order people ask about
 * them — not a feature list.
 */
function PricingPanel({
  seatPriceCents,
  seatCurrency,
  trial,
}: {
  seatPriceCents?: number | null;
  seatCurrency?: string | null;
  trial: boolean;
}) {
  const { i18n } = useLingui();
  const price = typeof seatPriceCents === "number" ? seatPriceCents : 500;
  return (
    <div
      className="rounded-lg p-4 flex flex-col gap-3"
      style={{ background: "var(--color-accent-soft)" }}
    >
      <div className="flex items-center gap-1.5 text-sm font-medium">
        <Cloud size={15} strokeWidth={1.7} /> Humla Cloud
      </div>
      <ul className="flex flex-col gap-2">
        {[
          { Icon: Users, text: msg`Notes, summaries and transcripts shared with your team` },
          { Icon: RefreshCw, text: msg`Synced across your devices and backed up off your Mac` },
          { Icon: MessageCircle, text: msg`Chat across everyone's notes, not just your own` },
        ].map(({ Icon, text }) => (
          <li key={text.id} className="flex items-start gap-2 text-sm">
            <Icon
              size={14}
              strokeWidth={1.7}
              className="shrink-0 mt-[3px] text-[var(--color-accent-text)]"
            />
            <span className="text-[var(--color-text-muted)] leading-snug">{i18n._(text)}</span>
          </li>
        ))}
      </ul>
      <div className="flex items-baseline gap-1.5 pt-0.5">
        <span className="text-2xl font-semibold tracking-tight">
          {formatSeatPrice(price, seatCurrency)}
        </span>
        <span className="text-xs text-[var(--color-text-muted)]">
          <Trans>per seat, per month</Trans>
        </span>
      </div>
      <p className="text-xs text-[var(--color-text-muted)]">
        {trial ? <Trans>14-day free trial · cancel anytime</Trans> : <Trans>Cancel anytime</Trans>}
      </p>
    </div>
  );
}

// ── stage: connect (no server configured) ────────────────────────────────────

function ConnectStage({ onClose }: { onClose: () => void }) {
  const { t } = useLingui();
  const refresh = useCloudStore((s) => s.refresh);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function useHumlaCloud() {
    setBusy(true);
    setError(null);
    try {
      await cloudApi.configure(HUMLA_CLOUD_URL);
      await refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Body>
        <Head
          title={t`Create a team workspace`}
          blurb={t`Humla works fully offline and your notes live on your Mac. A workspace is how you share them with other people.`}
        />
        <PricingPanel trial />
        <Err>{error}</Err>
      </Body>
      <Footer>
        <button
          type="button"
          onClick={useHumlaCloud}
          disabled={busy}
          className="nd-btn nd-btn-primary"
        >
          <Cloud size={14} strokeWidth={2} />
          {busy ? t`Connecting…` : t`Use Humla Cloud`}
        </button>
        <span className="flex-1" />
        <button
          type="button"
          onClick={onClose}
          className="text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-colors"
        >
          <Trans>Not now</Trans>
        </button>
      </Footer>
      <p className="px-6 pb-4 -mt-1 text-[11px] text-[var(--color-text-muted)]">
        <Trans>Running your own server? Connect it under Settings → Account.</Trans>
      </p>
    </>
  );
}

// ── stage: auth (configured, signed out) ─────────────────────────────────────

function AuthStage() {
  const { t } = useLingui();
  const status = useCloudStore((s) => s.status);
  const [mode, setMode] = useState<"signin" | "signup">("signup");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const auth = useCloudSignIn(email);
  const [password, setPassword] = useState("");
  const { busy, error } = auth;

  const isSignup = mode === "signup";
  const seatPrice = formatSeatPrice(status.seat_price_cents ?? 500, status.seat_currency);
  const canSubmit = !!email.trim() && !!password && (!isSignup || !!name.trim());

  async function submit() {
    if (!canSubmit) return;
    const signedIn = isSignup
      ? await auth.signUp(email.trim(), password, name.trim())
      : await auth.signIn(email.trim(), password);
    if (signedIn) setPassword("");
  }

  if (auth.step === "code") {
    return (
      <Body>
        <Head
          title={t`Two-factor authentication`}
          blurb={t`Your account asks for a second step when you sign in.`}
        />
        <TwoFactorCodeForm
          busy={busy}
          error={error}
          inputClassName={inputCls}
          onSubmit={(factor) => void auth.verify(factor).then((ok) => ok && setPassword(""))}
          onBack={auth.back}
        />
      </Body>
    );
  }

  return (
    <>
      <Body>
        <Head
          title={isSignup ? t`Create your account` : t`Sign in`}
        />
        <div className="flex flex-col gap-2.5">
          {isSignup && (
            <input
              className={inputCls}
              type="text"
              autoComplete="name"
              aria-label={t`Your name`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t`Your name`}
            />
          )}
          <input
            className={inputCls}
            type="email"
            autoComplete="username"
            aria-label={t`Email`}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onBlur={auth.emailBlurred}
            placeholder="you@example.com"
          />
          <input
            className={inputCls}
            type="password"
            autoComplete={isSignup ? "new-password" : "current-password"}
            aria-label={t`Password`}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
            placeholder={isSignup ? t`At least 8 characters` : "••••••••"}
          />
        </div>
        <MicrosoftSignIn auth={auth} />
        <Err>{error}</Err>
        {/* Branch, don't assert: a self-hosted server bills nothing, so quoting a
            per-seat price here would be the app inventing a charge. */}
        <p className="text-xs text-[var(--color-text-muted)]">
          {status.billing_enabled
            ? t`${seatPrice} per seat/mo after a 14-day free trial · cancel anytime`
            : t`Your own server — Humla bills nothing for it.`}
        </p>
      </Body>
      <Footer>
        <button
          type="button"
          onClick={submit}
          disabled={busy || !canSubmit}
          className="nd-btn nd-btn-primary"
        >
          {busy && !auth.waitingForMicrosoft
            ? isSignup
              ? t`Creating…`
              : t`Signing in…`
            : isSignup
              ? t`Create account`
              : t`Sign in`}
          <ArrowRight size={14} strokeWidth={2} />
        </button>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => {
            setMode(isSignup ? "signin" : "signup");
            auth.setError(null);
          }}
          className="text-xs text-[var(--color-interactive)] hover:underline"
        >
          {isSignup ? t`I already have an account` : t`Create an account instead`}
        </button>
      </Footer>
    </>
  );
}

// ── stage: name ──────────────────────────────────────────────────────────────

function NameStage({
  onCreated,
}: {
  onCreated: (ws: CloudWorkspace) => void;
}) {
  const { t } = useLingui();
  const status = useCloudStore((s) => s.status);
  const refreshCloud = useCloudStore((s) => s.refresh);
  const refreshNotes = useNotesStore((s) => s.refresh);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    const trimmed = name.trim();
    // Guarded rather than blur-committed: the old input created a workspace as
    // a side effect of clicking away from it.
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      const ws = await cloudApi.createWorkspace(trimmed);
      // Creating selects it backend-side, so both stores are now stale.
      await refreshCloud();
      await refreshNotes();
      onCreated(ws);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Body>
        <Head
          title={t`Name your workspace`}
        />
        <input
          autoFocus
          className={inputCls}
          aria-label={t`Workspace name`}
          value={name}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && create()}
          placeholder={t({ message: "Acme Inc", comment: "Placeholder: an example workspace name" })}
        />
        {status.billing_enabled ? (
          <PricingPanel
            seatPriceCents={status.seat_price_cents}
            seatCurrency={status.seat_currency}
            trial
          />
        ) : (
          <p className="text-xs leading-relaxed text-[var(--color-text-muted)]">
            <Trans>
              This is your own server, so there's no billing — the workspace is usable the moment it
              exists.
            </Trans>
          </p>
        )}
        <Err>{error}</Err>
      </Body>
      <Footer>
        <button
          type="button"
          onClick={create}
          disabled={busy || !name.trim()}
          className="nd-btn nd-btn-primary"
        >
          {busy ? t`Creating…` : t`Create workspace`}
          <ArrowRight size={14} strokeWidth={2} />
        </button>
      </Footer>
    </>
  );
}

// ── stage: trial ─────────────────────────────────────────────────────────────

function TrialStage({
  ws,
  justCreated,
  source,
  onClose,
  onStartOver,
}: {
  ws: CloudWorkspace;
  justCreated: boolean;
  source: CheckoutSource;
  onClose: () => void;
  /** Offered only on a RESUMED sheet — abandoning the first workspace's checkout
   *  shouldn't mean the sheet can only ever return to it. */
  onStartOver?: () => void;
}) {
  const { t } = useLingui();
  const status = useCloudStore((s) => s.status);
  const { state, busy, error, start } = useCheckout(ws.id, source);
  const wsName = ws.name;
  const { kind, trial, label } = billingCta(ws);
  const pastDue = kind === "portal";

  return (
    <>
      <Body>
        <WorkspaceRow ws={ws} justCreated={justCreated} note={justCreated ? t({ message: "created", comment: "Beside a workspace's name" }) : undefined} />
        <Head
          title={pastDue ? t`Fix the payment` : trial ? t`Start your free trial` : t`Subscribe`}
          blurb={
            pastDue
              ? t`A payment for this workspace didn't go through, so it's read-only for everyone in it until the payment method is updated.`
              : t`A workspace is read-only until its plan is live — nothing syncs and nobody can edit. This unlocks it for everyone in it.`
          }
        />
        {!pastDue && (
          <PricingPanel
            seatPriceCents={status.seat_price_cents}
            seatCurrency={status.seat_currency}
            trial={trial}
          />
        )}

        {state === "waiting" && (
          <p className="text-xs text-[var(--color-text-muted)] flex items-center gap-2">
            <span className="inline-block w-2 h-2 rounded-full bg-[var(--color-warning)] animate-pulse" />
            {pastDue ? (
              <Trans>Waiting for payment — finish it in your browser.</Trans>
            ) : (
              <Trans>Waiting for checkout — finish it in your browser.</Trans>
            )}
          </p>
        )}
        {state === "timeout" && (
          <div
            className="rounded-[var(--radius)] px-3 py-3"
            style={{ background: "var(--color-accent-soft)" }}
          >
            <p className="text-xs leading-relaxed text-[var(--color-text-muted)]">
              <Trans>
                No rush — <strong className="font-medium text-[var(--color-text)]">{wsName}</strong> is
                saved. You can finish billing any time in Settings → Account.
              </Trans>
            </p>
          </div>
        )}
        <Err>{error}</Err>
      </Body>
      <Footer>
        <button
          type="button"
          onClick={() => void start(kind)}
          disabled={busy}
          className="nd-btn nd-btn-primary"
        >
          <ExternalLink size={14} strokeWidth={2} />
          {busy
            ? t`Opening…`
            : state !== "idle"
              ? pastDue
                ? t`Reopen billing`
                : t`Reopen checkout`
              : label}
        </button>
        <span className="flex-1" />
        {onStartOver && (
          <button
            type="button"
            onClick={onStartOver}
            className="text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-colors"
          >
            <Trans>Create a different one</Trans>
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className="text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-colors"
        >
          <Trans>Later</Trans>
        </button>
      </Footer>
      <p className="px-6 pb-4 -mt-1 text-[11px] text-[var(--color-text-muted)]">
        <Trans>Billing opens Stripe in your browser. This updates itself when you're done.</Trans>
      </p>
    </>
  );
}

// ── stage: invite ────────────────────────────────────────────────────────────

type Invited = { email: string; status: "added" | "invited" | "pending" };

function InviteStage({
  ws,
  justCreated,
  onClose,
}: {
  ws: CloudWorkspace;
  justCreated: boolean;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const billed = useCloudStore((s) => s.status.billing_enabled);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Invited[]>([]);

  async function invite() {
    const addr = email.trim();
    if (!addr || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await cloudApi.inviteMember(ws.id, addr);
      setSent((prev) => [
        ...prev,
        { email: addr, status: result === "invited" || result === "pending" ? result : "added" },
      ]);
      setEmail("");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const live = planIsLive(ws);

  return (
    <>
      <Body>
        <WorkspaceRow
          ws={ws}
          justCreated={justCreated}
          note={
            live
              ? ws.plan_status === "trialing"
                ? t({ message: "trial started", comment: "Beside a workspace's name" })
                : t({ message: "active", comment: "Beside a workspace's name" })
              : t({ message: "ready", comment: "Beside a workspace's name" })
          }
        />
        <Head
          title={t`Invite your team`}
          blurb={
            // The seat sentence is only true where something bills; `stageFor`
            // routes a self-hosted workspace straight here, so it reaches this
            // copy without ever passing a price.
            billed
              ? t`Anyone you add can read and write the workspace's notes. Each member is a seat on the next invoice, prorated.`
              : t`Anyone you add can read and write the workspace's notes.`
          }
        />
        <div className="flex gap-2">
          <input
            autoFocus
            className={inputCls}
            type="email"
            aria-label={t`Teammate's email`}
            value={email}
            disabled={busy}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && invite()}
            placeholder="teammate@example.com"
          />
          <button
            type="button"
            onClick={invite}
            disabled={busy || !email.trim()}
            className="nd-btn shrink-0"
          >
            <Mail size={14} strokeWidth={2} />
            {busy ? t`Sending…` : t`Invite`}
          </button>
        </div>
        {sent.length > 0 && (
          <ul className="flex flex-col gap-1.5">
            {sent.map((s) => (
              <li key={s.email} className="flex items-center gap-2 text-xs">
                <Check
                  size={13}
                  strokeWidth={2.5}
                  className="shrink-0 text-[var(--color-success)]"
                />
                <span className="truncate">{s.email}</span>
                <span className="text-[var(--color-text-muted)] shrink-0">
                  {/* "invited" has no account yet, so nothing happens until they
                      sign up AND verify — saying "added" there would be a lie. */}
                  {s.status === "invited"
                    ? t`invited by email`
                    : s.status === "pending"
                      ? t`Invite sent. They join when they accept.`
                      : t({ message: "added", comment: "Beside an email: they are now in the workspace" })}
                </span>
              </li>
            ))}
          </ul>
        )}
        <Err>{error}</Err>
      </Body>
      <Footer>
        <button type="button" onClick={onClose} className="nd-btn nd-btn-primary">
          <Trans>Done</Trans>
        </button>
        <span className="flex-1" />
        <span className="text-[11px] text-[var(--color-text-muted)]">
          <Trans>You can invite more people any time in Settings → Account.</Trans>
        </span>
      </Footer>
    </>
  );
}

// ── the sheet ────────────────────────────────────────────────────────────────

export function stageFor(
  status: {
    configured: boolean;
    logged_in: boolean;
    billing_enabled: boolean;
  },
  ws: CloudWorkspace | null,
): Stage {
  if (!status.configured) return "connect";
  if (!status.logged_in) return "auth";
  if (!ws) return "name";
  // Self-hosted servers don't bill, so a workspace is usable the moment it
  // exists — there is no plan to wait on.
  if (status.billing_enabled && !planIsLive(ws)) return "trial";
  return "invite";
}

export function NewWorkspaceModal({
  open,
  onClose,
  workspaceId = null,
  source = "new_workspace",
}: Props) {
  const { t } = useLingui();
  const status = useCloudStore((s) => s.status);
  const [created, setCreated] = useState<CloudWorkspace | null>(null);

  // Reopening RESUMES a workspace this sheet created but never got live, and
  // starts fresh otherwise. Without this, dismissing the sheet mid-checkout and
  // clicking "Create team workspace" again built a SECOND workspace while the
  // first sat unsubscribed and read-only — the one hole left in "you land in a
  // working workspace, never in the read-only state". Resuming is scoped to this
  // sheet's own unfinished work: an existing workspace that happens to be
  // unpaid must not hijack a deliberate request for a new one, which is why the
  // condition is `created`, not "any workspace whose plan isn't live".
  useEffect(() => {
    if (!open) return;
    setCreated((prev) => {
      if (!prev) return null;
      const live = planIsLive(
        useCloudStore.getState().status.workspaces.find((w) => w.id === prev.id) ?? prev,
      );
      return live ? null : prev;
    });
  }, [open]);

  const targetId = workspaceId ?? created?.id ?? null;
  // Server state wins over the object `createWorkspace` returned — that one is
  // always `plan_status: "none"`, and by the time checkout lands it is stale.
  const ws =
    (targetId
      ? (status.workspaces.find((w) => w.id === targetId) ??
        (status.current_workspace?.id === targetId ? status.current_workspace : null) ??
        (created?.id === targetId ? created : null))
      : null) ?? null;

  const stage = stageFor(status, ws);
  // Only true when THIS sheet made the workspace, not merely opened one.
  const justCreated = !!created && created.id === ws?.id;

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      padded={false}
      showHeader={false}
      title={t`Create a team workspace`}
    >
      {stage === "connect" && <ConnectStage onClose={onClose} />}
      {stage === "auth" && <AuthStage />}
      {stage === "name" && <NameStage onCreated={setCreated} />}
      {stage === "trial" && ws && (
        <TrialStage
          ws={ws}
          justCreated={justCreated}
          source={source}
          onClose={onClose}
          // Only when this sheet is resuming its own creation — with an id passed
          // in (the note banner) there is nothing to start over from.
          onStartOver={!workspaceId && created ? () => setCreated(null) : undefined}
        />
      )}
      {stage === "invite" && ws && (
        <InviteStage ws={ws} justCreated={justCreated} onClose={onClose} />
      )}
    </Modal>
  );
}

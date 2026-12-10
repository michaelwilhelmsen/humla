import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";
import type { OrgInvite } from "./cloud";
import { deletedAfter, POLICY_LABEL, POLICY_OFF } from "./orgPolicy";

export type ConsentItem = { label: string; value: string };

export type InviteConsent = {
  lead: string;
  /** The rules that are on, in the Policies list's words. */
  items: ConsentItem[];
  reason: string;
  visibility: string;
};

/** Where an invite comes from: "Bergen kommune · Invited by Kari". */
export function inviteFrom(invite: OrgInvite): string {
  const inviter = invite.invited_by_name;
  const from =
    invite.role === "admin"
      ? inviter
        ? t`Invited by ${inviter} as admin`
        : t`Invited as admin`
      : inviter
        ? t`Invited by ${inviter}`
        : "";
  return [invite.organisation_name, from].filter(Boolean).join(" · ");
}

/** What joining means, shown before accepting. Without the invite's policy
 *  (an older server) it says what an organisation can set, never which. */
export function inviteConsent(invite: OrgInvite): InviteConsent {
  const name = invite.organisation_name.trim();
  const visibility = name
    ? t`Your name will show to ${name}'s admins.`
    : t`Your name will show to the organisation's admins.`;
  const policy = invite.policy;
  if (!policy) {
    return {
      lead: name
        ? t`${name}'s policies will apply to Humla on this Mac. They can keep AI processing on this Mac, turn off keeping recorded audio, and delete notes after a set time.`
        : t`The organisation's policies will apply to Humla on this Mac. They can keep AI processing on this Mac, turn off keeping recorded audio, and delete notes after a set time.`,
      items: [],
      reason: "",
      visibility,
    };
  }
  const items: ConsentItem[] = [];
  if (policy.local_only) items.push({ label: POLICY_LABEL.local_only, value: t`On this Mac only` });
  if (policy.retention_days > 0) {
    items.push({ label: POLICY_LABEL.retention_days, value: deletedAfter(policy.retention_days) });
  }
  if (policy.audio_forbidden) items.push({ label: POLICY_LABEL.audio_forbidden, value: i18n._(POLICY_OFF) });
  if (policy.telemetry_off) items.push({ label: POLICY_LABEL.telemetry_off, value: i18n._(POLICY_OFF) });
  return {
    lead: items.length
      ? name
        ? t`${name}'s policies will apply to Humla on this Mac:`
        : t`The organisation's policies will apply to Humla on this Mac:`
      : name
        ? t`${name} sets no policies on this Mac.`
        : t`The organisation sets no policies on this Mac.`,
    items,
    reason: items.length ? (invite.policy_reason ?? "").trim() : "",
    visibility,
  };
}

import { ipc } from "./ipc";

/** Whether this Mac can detect meetings (macOS 14+). A failed check counts as
 *  yes: the feature is on by default, and a hiccup mustn't hide it. */
export function detectsMeetings(): Promise<boolean> {
  return ipc.meetingDetectionSupported().then((ok) => ok !== false, () => true);
}

// Meeting detection is explained once: by the onboarding wizard's Meetings step,
// or by Home's card for an install that finished setup without meeting it.

export async function showsMeetingNotice(): Promise<boolean> {
  const [setUp, unseen, supported] = await Promise.all([
    ipc.getSetting("onboarding_completed").then((v) => v === "true", () => false),
    ipc.getSetting("meeting_notice").then((v) => v !== "seen", () => false),
    detectsMeetings(),
  ]);
  return setUp && unseen && supported;
}

export async function markMeetingNoticeSeen(): Promise<void> {
  await ipc.setSetting("meeting_notice", "seen").catch(() => {});
}

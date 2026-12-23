import { ipc } from "./ipc";
import { detectsMeetings } from "./meetingDetection";

// What is offered once: by the onboarding wizard's Meetings step, or by a card
// on Home for an install that finished setup without meeting it. Both need the
// macOS that detects meetings.
type Notice = "meeting_notice" | "calendar_notice";

/** Whether Home still has this one to show. */
export async function showsNotice(notice: Notice): Promise<boolean> {
  const [setUp, unseen, supported] = await Promise.all([
    ipc.getSetting("onboarding_completed").then((v) => v === "true", () => false),
    ipc.getSetting(notice).then((v) => v !== "seen", () => false),
    detectsMeetings(),
  ]);
  return setUp && unseen && supported;
}

export async function markNoticeSeen(notice: Notice): Promise<void> {
  await ipc.setSetting(notice, "seen").catch(() => {});
}

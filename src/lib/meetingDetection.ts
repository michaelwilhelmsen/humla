import { ipc } from "./ipc";

/** Whether this Mac can detect meetings (macOS 14+). A failed check counts as
 *  yes: the feature is on by default, and a hiccup mustn't hide it. */
export function detectsMeetings(): Promise<boolean> {
  return ipc.meetingDetectionSupported().then((ok) => ok !== false, () => true);
}

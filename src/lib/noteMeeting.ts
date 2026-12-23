import { useEffect, useState } from "react";
import { ipc, onNotesChanged } from "./ipc";

/** Whether the note is a meeting's in the calendar (#298). A note can become one
 *  while it is open, and stays one. */
export function useHasMeeting(noteId: string | undefined): boolean {
  const [known, setKnown] = useState<string | null>(null);
  const has = noteId !== undefined && known === noteId;

  useEffect(() => {
    if (!noteId || has) return;
    let live = true;
    let unlisten: (() => void) | undefined;
    const ask = () =>
      void ipc.calendarHasMeeting(noteId).then(
        (yes) => {
          if (live && yes) setKnown(noteId);
        },
        () => {},
      );
    ask();
    void onNotesChanged(ask).then((off) => {
      if (live) unlisten = off;
      else off();
    });
    return () => {
      live = false;
      unlisten?.();
    };
  }, [noteId, has]);

  return has;
}

/** The names of those who may have spoken at the note's meeting. */
export async function readInvited(noteId: string): Promise<string[]> {
  const answer = await ipc.calendarNoteMeeting(noteId);
  if (answer.state !== "found") return [];
  return answer.meeting.people.filter((p) => p.name && !p.declined).map((p) => p.name);
}

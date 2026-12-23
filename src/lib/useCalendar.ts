import { useEffect, useMemo, useRef, useState } from "react";
import { onCalendarChanged } from "./ipc";

/** How long to wait after one read before the next: an account that syncs
 *  reports a change for every event. It doubles while they keep coming. */
const PAUSE = 500;
const LONGEST_PAUSE = 4_000;

/** Runs `work` at once, and once more for however many calls come before it is
 *  done and the pause has passed. */
function coalesced(work: () => Promise<void>): () => void {
  let due = false;
  let busy = false;
  return async () => {
    due = true;
    if (busy) return;
    busy = true;
    for (let pause = PAUSE; due; pause = Math.min(pause * 2, LONGEST_PAUSE)) {
      due = false;
      await work();
      await new Promise((done) => setTimeout(done, pause));
    }
    busy = false;
  };
}

/** What `read` answers about the calendar, asked again when the calendar
 *  changes and when the window comes back. While the window can't be seen,
 *  nothing is read, nor while not `active`. A failed read keeps the last answer.
 *  `read` has to be the same function on every render. */
export function useCalendar<T>(read: () => Promise<T>, active = true) {
  const [{ stored, edits, failed }, setState] = useState<{
    /** What was read last, with what has been saved since. */
    stored: T | null;
    /** The changes being saved, oldest first. */
    edits: ((was: T) => T)[];
    failed: boolean;
  }>({ stored: null, edits: [], failed: false });
  const saves = useRef({ running: 0, finished: 0 });

  const ask = useMemo(
    () =>
      coalesced(async () => {
        const { finished } = saves.current;
        // A read that overlaps a save can answer with how things were before it.
        const stale = () => saves.current.running > 0 || saves.current.finished !== finished;
        await read().then(
          (stored) => {
            if (!stale()) setState((was) => ({ ...was, stored, failed: false }));
          },
          () => {
            if (!stale()) setState((was) => ({ ...was, failed: true }));
          },
        );
      }),
    [read],
  );

  useEffect(() => {
    if (!active) return;
    let live = true;
    let unlisten: (() => void) | undefined;
    const askIfSeen = () => {
      if (!document.hidden) ask();
    };
    ask();
    window.addEventListener("focus", ask);
    document.addEventListener("visibilitychange", askIfSeen);
    void onCalendarChanged(askIfSeen).then((off) => {
      if (live) unlisten = off;
      else off();
    });
    return () => {
      live = false;
      window.removeEventListener("focus", ask);
      document.removeEventListener("visibilitychange", askIfSeen);
      unlisten?.();
    };
  }, [ask, active]);

  /** Shows `edit` at once, and takes it back if `save` fails. */
  async function change(edit: (was: T) => T, save: () => Promise<void>) {
    setState((was) => ({ ...was, edits: [...was.edits, edit] }));
    saves.current.running += 1;
    let saved = false;
    try {
      await save();
      saved = true;
    } finally {
      saves.current.running -= 1;
      saves.current.finished += 1;
      setState((was) => ({
        ...was,
        stored: saved && was.stored !== null ? edit(was.stored) : was.stored,
        edits: was.edits.filter((e) => e !== edit),
      }));
      ask();
    }
  }

  const answer = stored === null ? null : edits.reduce<T>((was, edit) => edit(was), stored);
  return { answer, failed, ask, change };
}

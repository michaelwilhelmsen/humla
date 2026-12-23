import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { ipc } from "../lib/ipc";
import { useNotesStore } from "../lib/store";
import { CalendarNotice } from "../components/CalendarNotice";
import { HomeCards } from "../components/HomeCards";
import { NemotronOffer } from "../components/NemotronOffer";
import { MeetingNotice } from "../components/MeetingNotice";
import { ReleaseNotes } from "../components/ReleaseNotes";
import { SystemAudioOffer } from "../components/SystemAudioOffer";
import { UpNext } from "../components/UpNext";
import humlaIcon from "../../src-tauri/icons/icon.png";

export function Home() {
  const navigate = useNavigate();
  const notes = useNotesStore((s) => s.notes);
  const upsert = useNotesStore((s) => s.upsertLocal);
  const { t } = useLingui();

  const { total, summarized } = useMemo(() => {
    let summarized = 0;
    for (const n of notes) if (n.summary.trim()) summarized += 1;
    return { total: notes.length, summarized };
  }, [notes]);

  async function newNote() {
    const note = await ipc.createNote();
    upsert(note);
    navigate(`/note/${note.id}`);
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="home-content">
        <div className="home-welcome">
          <div className="flex flex-col items-center gap-3">
            <img
              src={humlaIcon}
              alt="Humla"
              width={72}
              height={72}
              style={{ filter: "drop-shadow(0 6px 20px rgba(0, 0, 0, 0.16))" }}
            />
            <h1 className="text-4xl font-semibold tracking-tight leading-none">Humla</h1>
          </div>
          <p className="text-sm text-[var(--color-text-muted)] tabular-nums">
            {t`${plural(total, { one: "# note", other: "# notes" })}, ${summarized} summarized`}
          </p>
          <button onClick={newNote} className="nd-btn nd-btn-primary no-drag mt-1">
            <Plus size={15} strokeWidth={1.8} />
            <Trans>New note</Trans>
          </button>
        </div>
        <UpNext />
        <HomeCards>
          <CalendarNotice />
          <MeetingNotice />
          <SystemAudioOffer />
          <NemotronOffer />
        </HomeCards>
        <ReleaseNotes />
      </div>
    </div>
  );
}

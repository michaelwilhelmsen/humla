import { beforeEach, describe, expect, it } from "vitest";
import { createNoteForRoute } from "./createNote";
import { useNotesStore } from "./store";
import { mockTauri } from "../test/tauri";
import { makeNote } from "../test/fixtures";

beforeEach(() => {
  useNotesStore.setState({
    notes: [],
    folders: [{ id: "f1", name: "Engineering", created_at: 0, updated_at: 0 }],
  });
});

describe("createNoteForRoute", () => {
  it("passes folderId when inside a known folder and upserts the note", async () => {
    const calls: unknown[] = [];
    mockTauri({
      notes_create: (args) => {
        calls.push(args);
        const folderId = (args as { folderId?: string | null }).folderId ?? null;
        return makeNote({ id: "n1", folder_id: folderId });
      },
    });

    const note = await createNoteForRoute("/folder/f1");
    expect(calls).toEqual([{ folderId: "f1" }]);
    expect(note.folder_id).toBe("f1");
    expect(useNotesStore.getState().notes[0]?.folder_id).toBe("f1");
  });

  it("passes folderId from a folder chat route", async () => {
    const calls: unknown[] = [];
    mockTauri({
      notes_create: (args) => {
        calls.push(args);
        return makeNote({ id: "n2", folder_id: "f1" });
      },
    });

    await createNoteForRoute("/folder/f1/chat");
    expect(calls).toEqual([{ folderId: "f1" }]);
  });

  it("passes null outside a folder or for an unknown folder id", async () => {
    const calls: unknown[] = [];
    mockTauri({
      notes_create: (args) => {
        calls.push(args);
        return makeNote({ id: "n3", folder_id: null });
      },
    });

    await createNoteForRoute("/all-notes");
    await createNoteForRoute("/folder/missing");
    expect(calls).toEqual([{ folderId: null }, { folderId: null }]);
  });
});

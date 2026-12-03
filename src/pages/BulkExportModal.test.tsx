import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BulkExportModal } from "./BulkExportModal";
import { mockTauri } from "../test/tauri";
import { makeNote } from "../test/fixtures";
import { formatExportDate } from "../lib/exportFilenames";

describe("BulkExportModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("exports multiple notes to a chosen directory and appends date on duplicate names", async () => {
    const d1 = new Date(2026, 11, 1).getTime();
    const d2 = new Date(2026, 11, 3).getTime();
    const exported: unknown[] = [];
    const onExported = vi.fn();
    const onClose = vi.fn();

    mockTauri({
      "plugin:dialog|open": () => "/tmp/exports",
      export_note: (args) => {
        exported.push(args);
      },
    });

    const notes = [
      makeNote({ id: "n1", title: "Weekly Sync", summary: "First", created_at: d1 }),
      makeNote({ id: "n2", title: "Weekly Sync", summary: "Second", created_at: d2 }),
      makeNote({ id: "n3", title: "Roadmap", summary: "Third", created_at: d2 }),
    ];

    render(<BulkExportModal notes={notes} open onClose={onClose} onExported={onExported} />);

    await userEvent.click(screen.getByRole("button", { name: "Export…" }));

    await waitFor(() => expect(exported).toHaveLength(3));
    expect(exported).toEqual([
      expect.objectContaining({
        noteId: "n1",
        spec: expect.objectContaining({ path: `/tmp/exports/weekly-sync-${formatExportDate(d1)}.md` }),
      }),
      expect.objectContaining({
        noteId: "n2",
        spec: expect.objectContaining({ path: `/tmp/exports/weekly-sync-${formatExportDate(d2)}.md` }),
      }),
      expect.objectContaining({
        noteId: "n3",
        spec: expect.objectContaining({ path: "/tmp/exports/roadmap.md" }),
      }),
    ]);
    expect(onExported).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

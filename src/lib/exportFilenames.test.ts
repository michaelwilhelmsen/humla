import { describe, expect, it } from "vitest";
import { buildExportFilenames, formatExportDate } from "./exportFilenames";
import { makeNote } from "../test/fixtures";

describe("buildExportFilenames", () => {
  it("defaults to each note's slugged title when names are unique", () => {
    const notes = [
      makeNote({ id: "n1", title: "Sprint Review", created_at: new Date(2026, 11, 1).getTime() }),
      makeNote({ id: "n2", title: "1:1 Notes", created_at: new Date(2026, 11, 2).getTime() }),
    ];
    const names = buildExportFilenames(notes, "md");
    expect(names.get("n1")).toBe("sprint-review.md");
    expect(names.get("n2")).toBe("1-1-notes.md");
  });

  it("appends the note date when two notes share the same name", () => {
    const d1 = new Date(2026, 11, 1).getTime();
    const d2 = new Date(2026, 11, 3).getTime();
    const notes = [
      makeNote({ id: "n1", title: "Weekly Sync", created_at: d1 }),
      makeNote({ id: "n2", title: "Weekly Sync", created_at: d2 }),
      makeNote({ id: "n3", title: "Unique", created_at: d2 }),
    ];
    const names = buildExportFilenames(notes, "pdf");
    expect(names.get("n1")).toBe(`weekly-sync-${formatExportDate(d1)}.pdf`);
    expect(names.get("n2")).toBe(`weekly-sync-${formatExportDate(d2)}.pdf`);
    expect(names.get("n3")).toBe("unique.pdf");
  });

  it("disambiguates notes that share both name and date", () => {
    const d = new Date(2026, 11, 3).getTime();
    const notes = [
      makeNote({ id: "n1", title: "Standup", created_at: d }),
      makeNote({ id: "n2", title: "Standup", created_at: d }),
    ];
    const names = buildExportFilenames(notes, "txt");
    const date = formatExportDate(d);
    expect(names.get("n1")).toBe(`standup-${date}.txt`);
    expect(names.get("n2")).toBe(`standup-${date}-2.txt`);
  });
});

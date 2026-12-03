import { type Note } from "./ipc";
import { slug } from "../pages/ExportModal";

export function formatExportDate(epochMs: number): string {
  const d = new Date(epochMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function buildExportFilenames(notes: Note[], ext: string): Map<string, string> {
  const stemCounts = new Map<string, number>();
  for (const n of notes) {
    const stem = slug(n.title);
    stemCounts.set(stem, (stemCounts.get(stem) ?? 0) + 1);
  }

  const used = new Map<string, number>();
  const out = new Map<string, string>();
  for (const n of notes) {
    const stem = slug(n.title);
    const base =
      (stemCounts.get(stem) ?? 0) > 1 ? `${stem}-${formatExportDate(n.created_at)}` : stem;
    const seen = used.get(base) ?? 0;
    used.set(base, seen + 1);
    const uniqueStem = seen === 0 ? base : `${base}-${seen + 1}`;
    out.set(n.id, `${uniqueStem}.${ext}`);
  }
  return out;
}

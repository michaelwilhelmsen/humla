import { BulkActionBar } from "./BulkActionBar";
import { BulkExportModal } from "../pages/BulkExportModal";
import { Modal } from "../pages/settings/components/Modal";
import { type useNoteSelection } from "../lib/useNoteSelection";

export function BulkNotesActions({
  selection,
}: {
  selection: ReturnType<typeof useNoteSelection>;
}) {
  const {
    folders,
    selected,
    selectedNotes,
    busy,
    confirmDelete,
    setConfirmDelete,
    exportOpen,
    setExportOpen,
    clearSelection,
    doDelete,
    doMove,
  } = selection;

  return (
    <>
      {selected.size >= 1 && (
        <BulkActionBar
          count={selected.size}
          folders={folders}
          busy={busy}
          onDelete={() => setConfirmDelete(true)}
          onMove={doMove}
          onExport={() => setExportOpen(true)}
          onCancel={clearSelection}
        />
      )}

      <Modal
        open={confirmDelete}
        onClose={() => {
          if (!busy) setConfirmDelete(false);
        }}
        title="Delete notes"
      >
        <p className="text-[14px] text-[var(--color-text)]">
          Move {selected.size} {selected.size === 1 ? "note" : "notes"} to Trash? You can restore
          {selected.size === 1 ? " it" : " them"} later.
        </p>
        <div className="flex justify-end gap-2 mt-5">
          <button className="nd-btn" onClick={() => setConfirmDelete(false)} disabled={busy}>
            Cancel
          </button>
          <button
            className="nd-btn"
            style={{ color: "var(--color-danger)" }}
            onClick={doDelete}
            disabled={busy}
          >
            Delete
          </button>
        </div>
      </Modal>

      <BulkExportModal
        notes={selectedNotes}
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        onExported={clearSelection}
      />
    </>
  );
}

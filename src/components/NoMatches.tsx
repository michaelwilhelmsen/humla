import { Files, X } from "lucide-react";

/**
 * A note grid that a search or a filter emptied, with the one step most likely
 * to bring notes back: the filters go first, since they are what a search ran
 * inside; then, in a folder, the same search over every note.
 */
export function NoMatches({
  message,
  filtered,
  onClearFilters,
  onClearQuery,
  onSearchAll,
}: {
  message: string;
  filtered: boolean;
  onClearFilters: () => void;
  onClearQuery: () => void;
  onSearchAll?: () => void;
}) {
  return (
    <div className="max-w-[1180px] mx-auto w-full px-8 pt-16 flex flex-col items-center gap-4 text-center text-sm text-[var(--color-text-muted)]">
      <p>{message}</p>
      {filtered ? (
        <button type="button" className="nd-btn no-drag" onClick={onClearFilters}>
          <X size={15} strokeWidth={1.8} />
          Clear filters
        </button>
      ) : onSearchAll ? (
        <button type="button" className="nd-btn no-drag" onClick={onSearchAll}>
          <Files size={15} strokeWidth={1.6} />
          Search all notes
        </button>
      ) : (
        <button type="button" className="nd-btn no-drag" onClick={onClearQuery}>
          <X size={15} strokeWidth={1.8} />
          Clear search
        </button>
      )}
    </div>
  );
}

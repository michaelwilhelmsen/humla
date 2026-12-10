import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Files, X } from "lucide-react";

/** Where the grid searched: every note, or one folder's. */
export type NoMatchesScope = "all" | "folder";

function noMatchesMessage(query: string, filtered: boolean, scope: NoMatchesScope): string {
  if (!query) return t`No notes match these filters.`;
  if (scope === "folder") {
    return filtered
      ? t`No notes in this folder match “${query}” with these filters.`
      : t`No notes in this folder match “${query}”.`;
  }
  return filtered ? t`No notes match “${query}” with these filters.` : t`No notes match “${query}”.`;
}

/**
 * A note grid that a search or a filter emptied, with the one step most likely
 * to bring notes back: the filters go first, since they are what a search ran
 * inside; then, in a folder, the same search over every note.
 */
export function NoMatches({
  query,
  filtered,
  scope,
  onClearFilters,
  onClearQuery,
  onSearchAll,
}: {
  query: string;
  filtered: boolean;
  scope: NoMatchesScope;
  onClearFilters: () => void;
  onClearQuery: () => void;
  onSearchAll?: () => void;
}) {
  useLingui();
  return (
    <div className="max-w-[1180px] mx-auto w-full px-8 pt-16 flex flex-col items-center gap-4 text-center text-sm text-[var(--color-text-muted)]">
      <p>{noMatchesMessage(query, filtered, scope)}</p>
      {filtered ? (
        <button type="button" className="nd-btn no-drag" onClick={onClearFilters}>
          <X size={15} strokeWidth={1.8} />
          <Trans>Clear filters</Trans>
        </button>
      ) : onSearchAll ? (
        <button type="button" className="nd-btn no-drag" onClick={onSearchAll}>
          <Files size={15} strokeWidth={1.6} />
          <Trans>Search all notes</Trans>
        </button>
      ) : (
        <button type="button" className="nd-btn no-drag" onClick={onClearQuery}>
          <X size={15} strokeWidth={1.8} />
          <Trans>Clear search</Trans>
        </button>
      )}
    </div>
  );
}

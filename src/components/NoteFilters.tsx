import { ArrowDownUp, Building2, CircleDot, Files, Search, User, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { Trans, useLingui } from "@lingui/react/macro";
import { type Client } from "../lib/ipc";
import { useCloudStore } from "../lib/cloud";
import {
  NOTE_FILTER_LABEL,
  NO_FILTER,
  UNASSIGNED,
  filterActive,
  type NoteFilter,
  type NoteState,
} from "../lib/noteList";
import { cn } from "../lib/cn";
import { NOTE_SORTS, NOTE_SORT_LABEL, type NoteSort } from "../lib/noteSort";
import { SelectablePopover, type PopoverItem } from "./SelectablePopover";

// The filter bar above the note grid: the search query, how far a note has
// got, whose client it is, who recorded it, and whether it is filed anywhere,
// with the grid's order at the far end.

const STATES: NoteState[] = ["empty", "notes", "recorded", "transcribed", "summarized"];

export function NoteFilters({
  value,
  onChange,
  clients,
  showUnfiled,
  query = "",
  onClearQuery,
  onSearchAll,
  sort,
  onSort,
}: {
  value: NoteFilter;
  onChange: (next: NoteFilter) => void;
  clients: Client[];
  /** False where the toggle can't narrow anything: a library with no folders,
   *  and a folder view, whose every note is filed here. */
  showUnfiled: boolean;
  /** The search the grid is showing, as a chip that clears it. */
  query?: string;
  onClearQuery?: () => void;
  /** Inside a folder: the same search over every note. */
  onSearchAll?: () => void;
  sort: NoteSort;
  onSort: (sort: NoteSort) => void;
}) {
  // `useShallow` because `Object.values` builds a fresh array each call.
  const { t, i18n } = useLingui();
  const members = useCloudStore(useShallow((s) => Object.values(s.members)));
  const myId = useCloudStore((s) => s.status.user?.id ?? null);
  // A Personal library has one author, so the picker would offer a single name
  // that changes nothing.
  const showOwner = members.length > 1;
  const unfiled = value.folder === UNASSIGNED;

  return (
    <div className="flex flex-wrap items-center gap-1 -mx-2">
      {query && (
        <button
          type="button"
          aria-label={t`Clear search “${query}”`}
          title={t`Clear search`}
          className="nd-meta is-interactive is-selected no-drag"
          onClick={onClearQuery}
        >
          <Search size={14} strokeWidth={1.6} />
          <span className="truncate" style={{ maxWidth: 220 }}>{query}</span>
          <X size={14} strokeWidth={1.8} />
        </button>
      )}
      {query && onSearchAll && (
        <button type="button" className="nd-meta is-interactive no-drag" onClick={onSearchAll}>
          <Files size={14} strokeWidth={1.6} />
          <Trans>Search all notes</Trans>
        </button>
      )}
      <FilterPicker
        ariaLabel={t`Status`}
        icon={<CircleDot size={14} strokeWidth={1.6} />}
        allLabel={t`Any status`}
        items={STATES.map((s) => ({ id: s, label: i18n._(NOTE_FILTER_LABEL[s]) }))}
        active={value.state}
        onSelect={(state) => onChange({ ...value, state: state as NoteState | null })}
      />
      {clients.length > 0 && (
        <FilterPicker
          ariaLabel={t`Client`}
          icon={<Building2 size={14} strokeWidth={1.6} />}
          allLabel={t`Any client`}
          items={[
            { id: UNASSIGNED, label: t`No client` },
            ...clients.map((c) => ({ id: c.id, label: c.name })),
          ]}
          active={value.client}
          onSelect={(client) => onChange({ ...value, client })}
        />
      )}
      {showOwner && (
        <FilterPicker
          ariaLabel={t`Created by`}
          icon={<User size={14} strokeWidth={1.6} />}
          allLabel={t`Anyone`}
          // `owner` is who RECORDED a note, not who attended it — the same
          // wording the chat pin carries, so the two read as one idea.
          items={members.map((m) => ({
            id: m.id,
            label: m.id === myId ? t({ message: "Me", comment: "Filter: notes created by the signed-in user" }) : m.name || m.email,
          }))}
          active={value.owner}
          onSelect={(owner) => onChange({ ...value, owner })}
        />
      )}
      {/* A toggle, not a picker: the sidebar already navigates to a folder, so
          the only reach a folder axis adds here is the notes filed nowhere. */}
      {showUnfiled && (
        <label className={cn("nd-meta is-interactive no-drag", unfiled && "is-selected")}>
          <input
            type="checkbox"
            checked={unfiled}
            className="accent-[var(--color-accent-text)]"
            onChange={() => onChange({ ...value, folder: unfiled ? null : UNASSIGNED })}
          />
          <Trans>Only notes without a folder</Trans>
        </label>
      )}
      {filterActive(value) && (
        <button
          type="button"
          className="nd-meta is-interactive no-drag"
          onClick={() => onChange(NO_FILTER)}
        >
          <X size={14} strokeWidth={1.8} />
          <Trans comment="Button: clears every filter">Clear</Trans>
        </button>
      )}
      <div className="ml-auto">
        <SelectablePopover
          ariaLabel={t({ message: "Sort", comment: "Menu: how the notes are ordered" })}
          align="end"
          trigger={
            <span className="nd-meta is-interactive no-drag">
              <ArrowDownUp size={14} strokeWidth={1.6} />
              {i18n._(NOTE_SORT_LABEL[sort])}
            </span>
          }
          items={NOTE_SORTS.map((s) => ({ id: s, label: i18n._(NOTE_SORT_LABEL[s]) }))}
          activeId={sort}
          onSelect={(id) => {
            if (id) onSort(id as NoteSort);
          }}
        />
      </div>
    </div>
  );
}

function FilterPicker({
  ariaLabel,
  icon,
  allLabel,
  items,
  active,
  onSelect,
}: {
  ariaLabel: string;
  icon: React.ReactNode;
  /** The none row — selecting it drops this axis from the filter. */
  allLabel: string;
  items: PopoverItem[];
  active: string | null;
  onSelect: (id: string | null) => void;
}) {
  const label = (active ? items.find((i) => i.id === active)?.label : null) ?? allLabel;
  return (
    <SelectablePopover
      ariaLabel={ariaLabel}
      trigger={
        <span className={cn("nd-meta is-interactive no-drag", active !== null && "is-selected")}>
          {icon}
          <span className="truncate" style={{ maxWidth: 150 }}>{label}</span>
        </span>
      }
      items={items}
      activeId={active}
      onSelect={onSelect}
      noneLabel={allLabel}
    />
  );
}

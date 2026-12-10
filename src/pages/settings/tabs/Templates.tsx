import { useEffect, useState, type ReactNode } from "react";
import { plural } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Copy, Eye, Lock, Pencil, Plus, Trash2 } from "lucide-react";
import { ipc, type SummaryPrompt } from "../../../lib/ipc";
import { useCloudStore } from "../../../lib/cloud";
import {
  editableOrgs,
  isOrgTemplate,
  orgTemplateClientId,
  pickerTemplates,
  useActiveWorkspaceId,
  useAdminContent,
  useAdminOrgs,
  useOrgContentVersion,
  useOrgsState,
} from "../../../lib/orgContent";
import type { OrgSummary } from "../../../lib/orgPolicy";
import { ManagedBadge } from "../ManagedRow";
import { Segmented } from "../components/Segmented";
import { Select } from "../../../components/ui/Select";
import {
  SUMMARY_PRESETS,
  presetLabel,
  presetPromptForLang,
  presetTemplateText,
} from "../../../lib/presets";
import { inputClass } from "../types";
import { Modal } from "../components/Modal";

const quietBtnClass =
  "inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-pill-hover)] transition-colors";

type Draft = { id: string | null; name: string; content: string };

/** An organisation template in its editor. `every` is offered in every
 *  department; otherwise `workspaces` (the user's own departments) plus the
 *  `hidden` ones they aren't in, which the backend keeps. */
type OrgDraft = {
  orgId: string;
  clientId: string | null;
  name: string;
  content: string;
  every: boolean;
  workspaces: string[];
  hidden: number;
};

// Templates are `summary_prompts` rows. One created while a team workspace is
// active belongs to that workspace and syncs to every member, who can all edit
// it; personal ones stay on this Mac. The server refuses every template write
// from a viewer, and a new template always lands in the active workspace, so a
// viewer there can neither edit shared templates nor create one. An
// organisation's templates are read-only and listed only in the departments
// they are offered to, except to its admins, who see all of them and edit them
// on the server.
export function TemplatesSection({ language }: { language: string }) {
  const { t } = useLingui();
  const [templates, setTemplates] = useState<SummaryPrompt[]>([]);
  const [viewing, setViewing] = useState<{ name: string; content: string; template: string } | null>(null);
  const [editing, setEditing] = useState<Draft | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const workspaceName = useCloudStore(
    (s) => s.status.current_workspace?.name ?? s.status.locked_current_workspace?.name ?? null,
  );
  const currentRole = useCloudStore((s) => s.status.current_workspace?.role);
  const workspaces = useCloudStore((s) => s.status.workspaces);
  const activeWorkspaceId = useActiveWorkspaceId();
  const orgsState = useOrgsState();
  const orgs = orgsState ?? [];
  const orgVersion = useOrgContentVersion();
  const adminOrgs = useAdminOrgs();
  const twoFactorOn = useCloudStore((s) => s.status.two_factor?.enabled ?? false);
  const adminContent = useAdminContent(orgsState, adminOrgs, twoFactorOn);
  const [orgEditing, setOrgEditing] = useState<OrgDraft | null>(null);
  const [orgEditorError, setOrgEditorError] = useState<string | null>(null);
  const [orgSaving, setOrgSaving] = useState(false);
  const [orgError, setOrgError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    ipc
      .summaryPromptsList()
      .then((next) => {
        if (!cancelled) setTemplates(next);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [orgVersion]);

  async function refresh() {
    setTemplates(await ipc.summaryPromptsList());
  }

  async function save() {
    if (!editing) return;
    const name = editing.name.trim();
    if (!name) return;
    try {
      if (editing.id === null) {
        await ipc.summaryPromptsCreate(name, editing.content);
      } else {
        await ipc.summaryPromptsUpdate(editing.id, name, editing.content);
      }
      await refresh();
      setEditing(null);
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }

  async function remove(id: string) {
    try {
      await ipc.summaryPromptsDelete(id);
      await refresh();
      setConfirmDeleteId(null);
    } catch (e) {
      setError(String(e));
    }
  }

  function duplicate(name: string, content: string) {
    setEditing({ id: null, name: t`${name} (copy)`, content });
  }

  async function openOrgTemplate(tpl: SummaryPrompt) {
    const clientId = orgTemplateClientId(tpl);
    if (!tpl.org_id || !clientId) return;
    try {
      const d = await ipc.orgTemplateOpen(tpl.org_id, clientId);
      setOrgEditorError(null);
      setOrgEditing({
        orgId: tpl.org_id,
        clientId,
        name: d.name,
        content: d.content,
        every: d.workspaces.length === 0 && d.hidden === 0,
        workspaces: d.workspaces,
        hidden: d.hidden,
      });
      setOrgError(null);
    } catch (e) {
      setOrgError(String(e));
    }
  }

  function newOrgTemplate(orgId: string) {
    setOrgEditorError(null);
    setOrgEditing({ orgId, clientId: null, name: "", content: "", every: true, workspaces: [], hidden: 0 });
  }

  async function saveOrg() {
    if (!orgEditing) return;
    const d = orgEditing;
    setOrgSaving(true);
    try {
      await ipc.orgTemplateSave(d.orgId, d.clientId, d.name.trim(), d.content, d.every ? null : d.workspaces);
      setOrgEditing(null);
      setOrgEditorError(null);
      setOrgError(null);
      adminContent.reload();
      await refresh();
    } catch (e) {
      setOrgEditorError(String(e));
      adminContent.reload();
    } finally {
      setOrgSaving(false);
    }
  }

  async function removeOrg(tpl: SummaryPrompt) {
    const clientId = orgTemplateClientId(tpl);
    if (!tpl.org_id || !clientId) return;
    try {
      await ipc.orgTemplateDelete(tpl.org_id, clientId);
      setConfirmDeleteId(null);
      setOrgError(null);
      adminContent.reload();
      await refresh();
    } catch (e) {
      setConfirmDeleteId(null);
      setOrgError(String(e));
    }
  }

  const { org: offered, own } = pickerTemplates(templates, activeWorkspaceId, orgs);
  // An administered organisation is listed from the server once read, so its
  // admins see templates for departments they aren't in; until then, and for
  // everyone else, from the cache. Server rows are only shown here.
  const outsideConfig: OrgSummary[] =
    orgsState === null
      ? []
      : adminOrgs
          .filter((a) => !orgs.some((o) => o.id === a.id))
          .map((a) => ({ id: a.id, name: a.name, reason: "", vocabulary: [], workspaces: [] }));
  const { editable: administered, locked: twoFactorLocked } = editableOrgs(
    [...orgs, ...outsideConfig],
    adminOrgs,
    twoFactorOn,
  );
  const fromServer = (orgId?: string) => adminContent.list.find((a) => a.summary.id === orgId && a.content);
  const editable = administered.filter((o) => fromServer(o.id)).map((o) => fromServer(o.id)!.summary);
  const canAdmin = (tpl: SummaryPrompt) => !!fromServer(tpl.org_id);
  const serverRows: SummaryPrompt[] = adminContent.list.flatMap((a) =>
    (a.content?.templates ?? []).map((tpl) => ({
      id: `org_${a.summary.id}_${tpl.client_id}`,
      name: tpl.name,
      content: tpl.content,
      created_at: 0,
      updated_at: 0,
      workspace_id: "",
      org_id: a.summary.id,
      org_workspaces: tpl.workspaces,
    })),
  );
  const fromOrg: SummaryPrompt[] = [
    ...templates.filter((tpl) => isOrgTemplate(tpl) && !fromServer(tpl.org_id) && offered.includes(tpl)),
    ...serverRows,
  ];
  const adminErrors = adminContent.list.flatMap((a) => (a.error ? [a.error] : []));
  const shared = own.filter((tpl) => tpl.workspace_id);
  const personal = own.filter((tpl) => !tpl.workspace_id);
  const orgsShown = orgs.filter(
    (o) =>
      fromOrg.some((tpl) => tpl.org_id === o.id) ||
      editable.some((e) => e.id === o.id) ||
      twoFactorLocked.includes(o),
  );
  const departmentLabels = (tpl: SummaryPrompt) => {
    const named = departmentNames(tpl);
    const others = (tpl.org_workspaces ?? []).length - named.length;
    if (others === 0) return named;
    return [
      ...named,
      named.length > 0
        ? t`${plural(others, { one: "# other department", other: "# other departments" })}`
        : t`${plural(others, { one: "# department", other: "# departments" })}`,
    ];
  };
  const showOrgGroup = fromOrg.length > 0 || editable.length > 0 || twoFactorLocked.length > 0;
  const editingOrg = editable.find((o) => o.id === orgEditing?.orgId);
  const orgDepartments = (editingOrg?.workspaces ?? []).map((id) => ({
    id,
    name: workspaces.find((w) => w.id === id)?.name ?? id,
  }));
  const departmentNames = (tpl: SummaryPrompt) =>
    (tpl.org_workspaces ?? []).flatMap((id) => workspaces.find((w) => w.id === id)?.name ?? []);
  const inWorkspace = workspaceName !== null || shared.length > 0;
  const canCreate = !(inWorkspace && currentRole === "viewer");
  const canEdit = (tpl: SummaryPrompt) =>
    !tpl.workspace_id || workspaces.find((w) => w.id === tpl.workspace_id)?.role !== "viewer";
  const newButton = canCreate && (
    <button
      type="button"
      className="nd-btn"
      onClick={() => setEditing({ id: null, name: "", content: "" })}
    >
      <Plus size={14} aria-hidden /> <Trans>New template</Trans>
    </button>
  );

  const ownRow = (tpl: SummaryPrompt) => {
    const name = tpl.name;
    return confirmDeleteId === tpl.id ? (
      <ConfirmDelete
        key={tpl.id}
        title={t`Delete “${name}”?`}
        onCancel={() => setConfirmDeleteId(null)}
        onDelete={() => remove(tpl.id)}
      />
    ) : (
      <TemplateRow
        key={tpl.id}
        name={tpl.name}
        actions={
          !canEdit(tpl) ? (
            <button
              type="button"
              className={quietBtnClass}
              aria-label={t`View ${name}`}
              onClick={() => setViewing({ name: tpl.name, content: tpl.content, template: tpl.content })}
            >
              <Eye size={13} aria-hidden /> <Trans>View</Trans>
            </button>
          ) : (
            <>
              <button
                type="button"
                className={quietBtnClass}
                aria-label={t`Edit ${name}`}
                onClick={() => setEditing({ id: tpl.id, name: tpl.name, content: tpl.content })}
              >
                <Pencil size={13} aria-hidden /> <Trans>Edit</Trans>
              </button>
              <button
                type="button"
                className={quietBtnClass}
                aria-label={t`Delete ${name}`}
                onClick={() => setConfirmDeleteId(tpl.id)}
              >
                <Trash2 size={13} aria-hidden />
              </button>
            </>
          )
        }
      />
    );
  };

  return (
    <>
      {showOrgGroup && (
        <GroupSection
          title={t`From your organisation`}
          aside={
            <div className="flex flex-wrap items-center justify-end gap-1">
              {orgsShown.map((o) => (
                <ManagedBadge key={o.id} source={o.name} reason={o.reason} />
              ))}
              {editable.length > 0 && (
                <button type="button" className="nd-btn ml-1" onClick={() => newOrgTemplate(editable[0].id)}>
                  <Plus size={14} aria-hidden /> <Trans>New template</Trans>
                </button>
              )}
            </div>
          }
        >
          {fromOrg.map((tpl) => {
            const name = tpl.name;
            return confirmDeleteId === tpl.id ? (
              <ConfirmDelete
                key={tpl.id}
                title={t`Delete “${name}” for everyone?`}
                onCancel={() => setConfirmDeleteId(null)}
                onDelete={() => removeOrg(tpl)}
              />
            ) : (
              <TemplateRow
                key={tpl.id}
                name={tpl.name}
                locked={!canAdmin(tpl)}
                departments={departmentLabels(tpl)}
                actions={
                  canAdmin(tpl) ? (
                    <>
                      <button
                        type="button"
                        className={quietBtnClass}
                        aria-label={t`Edit ${name}`}
                        onClick={() => openOrgTemplate(tpl)}
                      >
                        <Pencil size={13} aria-hidden /> <Trans>Edit</Trans>
                      </button>
                      {canCreate && (
                        <button
                          type="button"
                          className={quietBtnClass}
                          aria-label={t`Duplicate ${name}`}
                          onClick={() => duplicate(tpl.name, tpl.content)}
                        >
                          <Copy size={13} aria-hidden />
                        </button>
                      )}
                      <button
                        type="button"
                        className={quietBtnClass}
                        aria-label={t`Delete ${name}`}
                        onClick={() => setConfirmDeleteId(tpl.id)}
                      >
                        <Trash2 size={13} aria-hidden />
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={quietBtnClass}
                        aria-label={t`View ${name}`}
                        onClick={() => setViewing({ name: tpl.name, content: tpl.content, template: tpl.content })}
                      >
                        <Eye size={13} aria-hidden /> <Trans>View</Trans>
                      </button>
                      {canCreate && (
                        <button
                          type="button"
                          className={quietBtnClass}
                          aria-label={t`Duplicate ${name}`}
                          onClick={() => duplicate(tpl.name, tpl.content)}
                        >
                          <Copy size={13} aria-hidden /> <Trans>Duplicate</Trans>
                        </button>
                      )}
                    </>
                  )
                }
              />
            );
          })}
          {fromOrg.length === 0 && editable.length > 0 && <EmptyRow />}
          {twoFactorLocked.map(({ id, name: orgName }) => (
            <p key={id} className="text-xs text-[var(--color-text-muted)] py-3.5">
              <Trans>
                {orgName} requires two-factor authentication to edit its templates. Set it up in Settings →
                Account.
              </Trans>
            </p>
          ))}
          {adminErrors.map((e) => (
            <p key={e} role="alert" className="text-xs py-3" style={{ color: "var(--color-danger)" }}>
              {e}
            </p>
          ))}
          {orgError && (
            <p role="alert" className="text-xs py-3" style={{ color: "var(--color-danger)" }}>
              {orgError}
            </p>
          )}
        </GroupSection>
      )}

      <GroupSection title={t`Built-in`}>
        {SUMMARY_PRESETS.map((p) => {
          const name = presetLabel(p);
          return (
            <TemplateRow
              key={p.value}
              name={name}
              actions={
                <>
                  <button
                    type="button"
                    className={quietBtnClass}
                    aria-label={t`View ${name}`}
                    onClick={() =>
                      setViewing({
                        name,
                        content: presetPromptForLang(p, language),
                        template: presetTemplateText(p),
                      })
                    }
                  >
                    <Eye size={13} aria-hidden /> <Trans>View</Trans>
                  </button>
                  {canCreate && (
                    <button
                      type="button"
                      className={quietBtnClass}
                      aria-label={t`Duplicate ${name}`}
                      onClick={() => duplicate(name, presetTemplateText(p))}
                    >
                      <Copy size={13} aria-hidden /> <Trans>Duplicate</Trans>
                    </button>
                  )}
                </>
              }
            />
          );
        })}
      </GroupSection>

      {inWorkspace && (
        <GroupSection
          title={workspaceName ? t`Shared in ${workspaceName}` : t`Shared`}
          aside={newButton}
        >
          {shared.length === 0 ? <EmptyRow /> : shared.map(ownRow)}
        </GroupSection>
      )}

      {(!inWorkspace || personal.length > 0) && (
        <GroupSection title={t`Your templates`} aside={inWorkspace ? undefined : newButton}>
          {personal.length === 0 ? <EmptyRow /> : personal.map(ownRow)}
        </GroupSection>
      )}

      {error && (
        <p className="text-sm break-all" style={{ color: "var(--color-danger)" }}>
          {error}
        </p>
      )}

      <Modal open={viewing !== null} onClose={() => setViewing(null)} title={viewing?.name ?? ""}>
        {viewing && (
          <div className="flex flex-col gap-3">
            <pre className="whitespace-pre-wrap text-sm leading-relaxed rounded-md border border-[var(--color-line)] bg-[var(--color-canvas)] p-3 font-[var(--font-sans)]">
              {viewing.content}
            </pre>
            {canCreate && (
              <div className="flex justify-end">
                <button
                  type="button"
                  className="nd-btn"
                  onClick={() => {
                    duplicate(viewing.name, viewing.template);
                    setViewing(null);
                  }}
                >
                  <Copy size={14} aria-hidden /> <Trans>Duplicate</Trans>
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={orgEditing !== null}
        onClose={() => setOrgEditing(null)}
        title={orgEditing?.clientId ? t`Edit organisation template` : t`New organisation template`}
      >
        {orgEditing && (
          <TemplateEditor
            value={orgEditing}
            onChange={setOrgEditing}
            onCancel={() => setOrgEditing(null)}
            onSave={saveOrg}
            error={orgEditorError}
            canSave={
              !orgSaving && (orgEditing.every || orgEditing.workspaces.length > 0 || orgEditing.hidden > 0)
            }
          >
            {orgEditing.clientId === null && editable.length > 1 && (
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-[var(--color-text-muted)]">
                  <Trans>Organisation</Trans>
                </span>
                <Select
                  ariaLabel={t`Organisation`}
                  value={orgEditing.orgId}
                  onChange={(orgId) => setOrgEditing({ ...orgEditing, orgId, workspaces: [] })}
                  options={editable.map((o) => ({ value: o.id, label: o.name }))}
                />
              </div>
            )}
            {(orgDepartments.length > 0 || orgEditing.hidden > 0) && (
              <DepartmentPicker
                draft={orgEditing}
                departments={orgDepartments}
                onChange={(every, chosen) => setOrgEditing({ ...orgEditing, every, workspaces: chosen })}
              />
            )}
          </TemplateEditor>
        )}
      </Modal>

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing?.id ? t`Edit template` : t`New template`}
      >
        {editing && (
          <TemplateEditor
            value={editing}
            onChange={setEditing}
            onCancel={() => setEditing(null)}
            onSave={save}
          />
        )}
      </Modal>
    </>
  );
}

function EmptyRow() {
  return (
    <p className="text-xs text-[var(--color-text-muted)] py-3.5">
      <Trans>No templates yet.</Trans>
    </p>
  );
}

function GroupSection({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="mb-8">
      <div className="flex items-center justify-between gap-3 mb-2.5 min-h-7">
        <h2 className="text-sm font-medium">{title}</h2>
        {aside}
      </div>
      <div className="flex flex-col divide-y divide-[var(--color-line)] rounded-[var(--radius-card)] border border-[var(--color-line-visible)] bg-[var(--color-surface)] px-4 py-1">
        {children}
      </div>
    </section>
  );
}

function TemplateRow({
  name,
  actions,
  locked = false,
  departments = [],
}: {
  name: string;
  actions: ReactNode;
  locked?: boolean;
  departments?: string[];
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1">
        {locked && (
          <Lock size={12} strokeWidth={2} aria-hidden className="shrink-0 text-[var(--color-text-muted)]" />
        )}
        <span className="text-sm truncate min-w-0">{name}</span>
        {departments.map((d) => (
          <span
            key={d}
            className="px-1.5 py-0.5 rounded-md text-xs text-[var(--color-text-muted)] bg-[var(--color-pill-hover)]"
          >
            {d}
          </span>
        ))}
      </div>
      <div className="flex gap-0.5 shrink-0">{actions}</div>
    </div>
  );
}

function ConfirmDelete({
  title,
  onCancel,
  onDelete,
}: {
  title: string;
  onCancel: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <div className="text-sm truncate">{title}</div>
        <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
          <Trans>Notes using it fall back to Meeting.</Trans>
        </p>
      </div>
      <div className="flex gap-1.5 shrink-0">
        <button type="button" className="nd-btn" onClick={onCancel}>
          <Trans>Cancel</Trans>
        </button>
        <button type="button" className="nd-btn" style={{ color: "var(--color-danger)" }} onClick={onDelete}>
          <Trans>Delete</Trans>
        </button>
      </div>
    </div>
  );
}

function DepartmentPicker({
  draft,
  departments,
  onChange,
}: {
  draft: OrgDraft;
  departments: { id: string; name: string }[];
  onChange: (every: boolean, workspaces: string[]) => void;
}) {
  const { t } = useLingui();
  const toggle = (id: string, on: boolean) =>
    onChange(false, on ? [...draft.workspaces, id] : draft.workspaces.filter((w) => w !== id));
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-medium text-[var(--color-text-muted)]">
        <Trans>Offered in</Trans>
      </span>
      <Segmented
        label={t`Offered in`}
        value={draft.every ? "every" : "some"}
        onChange={(v) => onChange(v === "every", draft.workspaces)}
        options={[
          { value: "every", label: t`Every department` },
          { value: "some", label: t`Some departments` },
        ]}
      />
      {!draft.every && (
        <div className="flex flex-col gap-1.5">
          {departments.map((d) => (
            <label key={d.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={draft.workspaces.includes(d.id)}
                onChange={(e) => toggle(d.id, e.target.checked)}
                className="h-4 w-4 accent-[var(--color-accent)]"
              />
              {d.name}
            </label>
          ))}
          {draft.hidden > 0 && (
            <p className="text-xs text-[var(--color-text-muted)]">
              <Plural
                value={draft.hidden}
                one="Also offered in # department you're not in."
                other="Also offered in # departments you're not in."
              />
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function TemplateEditor<T extends { name: string; content: string }>({
  value,
  onChange,
  onCancel,
  onSave,
  error = null,
  canSave = true,
  children,
}: {
  value: T;
  onChange: (next: T) => void;
  onCancel: () => void;
  onSave: () => void;
  error?: string | null;
  canSave?: boolean;
  children?: ReactNode;
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-[var(--color-text-muted)]">
          <Trans>Name</Trans>
        </span>
        <input
          type="text"
          value={value.name}
          onChange={(e) => onChange({ ...value, name: e.target.value })}
          placeholder={t`Team standup`}
          className={inputClass}
          autoFocus
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-[var(--color-text-muted)]">
          <Trans>Instructions</Trans>
        </span>
        <textarea
          value={value.content}
          onChange={(e) => onChange({ ...value, content: e.target.value })}
          rows={12}
          className={inputClass + " leading-relaxed"}
          placeholder={t`What the summary should contain.`}
        />
      </label>
      {children}
      {error && (
        <p role="alert" className="text-sm" style={{ color: "var(--color-danger)" }}>
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className="nd-btn" onClick={onCancel}>
          <Trans>Cancel</Trans>
        </button>
        <button
          type="button"
          className="nd-btn nd-btn-primary"
          disabled={!value.name.trim() || !canSave}
          onClick={onSave}
        >
          <Trans>Save template</Trans>
        </button>
      </div>
    </div>
  );
}

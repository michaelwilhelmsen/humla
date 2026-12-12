// Two-pane settings chrome inside the settings dialog: a sidebar of grouped
// section rows and a scrolling content area. `?tab=<id>` in the URL is the
// source of truth for the active section.

import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import type { MessageDescriptor } from "@lingui/core";
import { Trans, useLingui } from "@lingui/react/macro";
import { useSearchParams } from "react-router-dom";
import { SECTION_GROUPS, resolveSectionId, type SectionId } from "./sections";

export type SettingsSection = {
  id: SectionId;
  label: MessageDescriptor;
  icon: LucideIcon;
  content: ReactNode;
};

export function SettingsLayout({ sections }: { sections: SettingsSection[] }) {
  const { i18n } = useLingui();
  const [params, setParams] = useSearchParams();
  const activeId = resolveSectionId(params.get("tab"));
  const active = sections.find((s) => s.id === activeId) ?? sections[0];
  const groups = SECTION_GROUPS.map((g) => ({
    label: i18n._(g.label),
    sections: g.sections.flatMap((spec) => sections.filter((s) => s.id === spec.id)),
  })).filter((g) => g.sections.length > 0);

  return (
    <div className="h-full flex">
      <aside className="w-56 max-[800px]:w-48 shrink-0 bg-[var(--color-sidebar-bg)] px-4 py-6 overflow-y-auto">
        <h1 className="text-2xl font-light tracking-[-0.02em] mb-4 px-3">
          <Trans>Settings</Trans>
        </h1>
        <nav className="flex flex-col" role="tablist" aria-orientation="vertical">
          {groups.map((group, gi) => (
            <div
              key={group.label}
              role="group"
              aria-label={group.label}
              className={gi > 0 ? "mt-4" : ""}
            >
              <div className="px-3 pb-1 text-xs font-medium text-[var(--color-text-muted)]">
                {group.label}
              </div>
              <div className="flex flex-col gap-0.5">
                {group.sections.map((section) => {
                  const isActive = section.id === active?.id;
                  const Icon = section.icon;
                  return (
                    <button
                      key={section.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      tabIndex={isActive ? 0 : -1}
                      onKeyDown={event => {
                        const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
                        if (!step) return;
                        event.preventDefault();
                        const tabs = Array.from(event.currentTarget.closest("nav")!.querySelectorAll("button"));
                        const next = tabs[(tabs.indexOf(event.currentTarget) + step + tabs.length) % tabs.length];
                        next.focus();
                        next.click();
                      }}
                      onClick={() => setParams({ tab: section.id }, { replace: true })}
                      className={"nd-navrow text-left" + (isActive ? " is-active font-medium" : "")}
                    >
                      <Icon size={16} strokeWidth={1.6} aria-hidden className="shrink-0 opacity-85" />
                      <span className="truncate">{i18n._(section.label)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </aside>
      <div className="flex-1 min-h-0 min-w-0 overflow-y-auto">
        <div className="max-w-2xl mx-auto px-8 max-[800px]:px-5 py-7" role="tabpanel">
          {active?.content}
        </div>
      </div>
    </div>
  );
}

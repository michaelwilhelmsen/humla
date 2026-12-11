import type { ReactNode } from "react";
import { KeyRound } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/Popover";
import { StatusChip } from "../../pages/settings/components/StatusChip";
import { ProviderKeyCard, type KeyProvider } from "./ProviderKeyCard";
import { useKeyStored } from "./useProviderKey";
import { providerLabel } from "../../lib/providers";

/** A provider's key form in a popover, opened from `children`. */
export function KeyPopover({ provider, children }: { provider: KeyProvider; children: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[22rem] max-w-[22rem] p-3"
        // Escape closes the popover only, not the Settings dialog around it.
        onEscapeKeyDown={(e) => e.stopPropagation()}
      >
        <ProviderKeyCard provider={provider} compact />
      </PopoverContent>
    </Popover>
  );
}

/** The "Add key" chip, for a row whose provider has no key stored. */
export function AddKeyChip({ provider }: { provider: KeyProvider }) {
  return (
    <KeyPopover provider={provider}>
      <StatusChip icon={<KeyRound size={14} strokeWidth={1.8} aria-hidden />}>
        <Trans>Add key</Trans>
      </StatusChip>
    </KeyPopover>
  );
}

/** A provider's key as a settings row: stored (masked) with Change, or Add key. */
export function ApiKeyRow({ provider, description }: { provider: KeyProvider; description?: string }) {
  const { t } = useLingui();
  const stored = useKeyStored(provider);
  const label = providerLabel(provider);
  return (
    <div role="group" aria-label={t`${label} API key`} className="flex items-center justify-between gap-6 py-2.5">
      <div className="min-w-0">
        <div className="text-sm">{label}</div>
        {description && <p className="text-xs text-[var(--color-text-muted)] mt-0.5">{description}</p>}
      </div>
      {stored ? (
        <div className="flex shrink-0 items-center gap-3">
          <span className="text-sm tracking-wider text-[var(--color-text-muted)]">
            <span aria-hidden>••••••••</span>
            <span className="sr-only">{t`${label} key stored`}</span>
          </span>
          <KeyPopover provider={provider}>
            <button type="button" className="nd-btn" aria-label={t`Change ${label} key`}>
              <Trans>Change</Trans>
            </button>
          </KeyPopover>
        </div>
      ) : (
        <AddKeyChip provider={provider} />
      )}
    </div>
  );
}

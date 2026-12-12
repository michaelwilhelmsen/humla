import { Modal } from "./components/Modal";
import { X } from "lucide-react";
import { useLingui } from "@lingui/react/macro";
import { Settings } from "../Settings";

// Route-backed settings dialog. `/settings?tab=` stays the source of truth
// for what's shown; App renders this over the remembered background view
// instead of swapping the page out.
export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useLingui();
  return (
    <Modal open size="settings" onClose={onClose} title={t`Settings`} showHeader={false} padded={false}>
      <button
        type="button"
        onClick={onClose}
        aria-label={t`Close settings`}
        title={t`Close (Esc)`}
        className="absolute top-3 right-3 z-20 grid place-items-center w-8 h-8 rounded-full text-[var(--color-text-muted)] hover:bg-[var(--color-pill-hover)] hover:text-[var(--color-text)] transition-colors"
      >
        <X size={16} strokeWidth={1.8} />
      </button>
      <Settings />
    </Modal>
  );
}

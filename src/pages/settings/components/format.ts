import { intlLocale } from "../../../lib/locale";

/** Plural suffix: `1 note`, `2 notes`. */
export function s(n: number): string {
  return n === 1 ? "" : "s";
}

function fixed(n: number, digits: number): string {
  return new Intl.NumberFormat(intlLocale(), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    useGrouping: false,
  }).format(n);
}

export function formatBytes(n: number) {
  if (n >= 1024 * 1024 * 1024) return `${fixed(n / 1024 / 1024 / 1024, 2)} GB`;
  if (n >= 1024 * 1024) return `${fixed(n / 1024 / 1024, 0)} MB`;
  if (n >= 1024) return `${fixed(n / 1024, 0)} KB`;
  return `${n} B`;
}

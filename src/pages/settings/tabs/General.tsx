import { useLingui } from "@lingui/react/macro";
import { useThemeStore } from "../../../lib/theme";
import { usePaletteStore } from "../../../lib/palette";
import {
  INTERFACE_LANGUAGE_NAMES,
  INTERFACE_LOCALES,
  isInterfaceLocale,
  useLocaleStore,
} from "../../../lib/locale";
import { Select } from "../../../components/ui/Select";
import { Row, Section } from "../components/Section";
import { Segmented } from "../components/Segmented";
import { PALETTES, THEMES } from "../types";

// General owns appearance + the absorbed About content. Defaults moved to
// their sections (#15): language → Transcription, preset → Summaries.
export function GeneralTab() {
  const { t, i18n } = useLingui();
  const theme = useThemeStore((s) => s.theme);
  const setThemePref = useThemeStore((s) => s.setTheme);
  const palette = usePaletteStore((p) => p.palette);
  const setPalettePref = usePaletteStore((p) => p.setPalette);
  const choice = useLocaleStore((s) => s.choice);
  const setChoice = useLocaleStore((s) => s.setChoice);
  const managed = useLocaleStore((s) => s.managed);
  const managedName = managed && INTERFACE_LANGUAGE_NAMES[managed];

  return (
    <>
      <Section title={t`Language`}>
        <Row
          label={t`Interface language`}
          description={managedName ? t`This Mac's configuration sets the default.` : undefined}
          control={
            <Select
              ariaLabel={t`Interface language`}
              value={isInterfaceLocale(choice) ? choice : ""}
              onChange={(v) => setChoice(isInterfaceLocale(v) ? v : null)}
              options={[
                { value: "", label: managedName ? t`Default (${managedName})` : t`Match macOS` },
                ...INTERFACE_LOCALES.map((l) => ({ value: l, label: INTERFACE_LANGUAGE_NAMES[l] })),
              ]}
            />
          }
        />
      </Section>
      <Section title={t`Appearance`}>
        <Row
          label={t`Style`}
          control={
            <Segmented
              label={t`Style`}
              value={palette}
              onChange={setPalettePref}
              options={PALETTES}
            />
          }
        />
        <Row
          label={t`Light or dark`}
          control={
            <Segmented
              label={t`Light or dark`}
              value={theme}
              onChange={setThemePref}
              options={THEMES.map((o) => ({ value: o.value, label: i18n._(o.label) }))}
            />
          }
        />
      </Section>
    </>
  );
}

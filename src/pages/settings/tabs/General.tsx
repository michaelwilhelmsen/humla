import { Trans, useLingui } from "@lingui/react/macro";
import { useThemeStore } from "../../../lib/theme";
import { PALETTE_REGISTRY, usePaletteStore } from "../../../lib/palette";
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

  // The description is the selected design's own, so the row explains what is
  // actually on screen instead of describing the picker.
  const design = PALETTE_REGISTRY.find((p) => p.id === palette);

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
          label={t`Design`}
          description={
            design ? i18n._(design.description) : <Trans>Typeface, type scale and colours.</Trans>
          }
          control={
            <Segmented
              label={t`Design`}
              value={palette}
              onChange={setPalettePref}
              options={PALETTES.map((p) => ({ ...p, description: i18n._(p.description) }))}
            />
          }
        />
        <Row
          label={t`Theme`}
          control={
            <Segmented
              label={t`Theme`}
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

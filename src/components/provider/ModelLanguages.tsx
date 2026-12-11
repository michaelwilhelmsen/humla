import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { modelLanguages } from "../../lib/modelLanguages";

/** The languages a local model supports: its flags, or a count above six. */
export function ModelLanguages({ model }: { model: { languages: string[]; languageCount: number } }) {
  const { t } = useLingui();
  const line = modelLanguages(model);
  if (line.kind === "count") {
    return <span>{t`${plural(line.count, { one: "# language", other: "# languages" })}`}</span>;
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      {line.flags.map((f) =>
        f.flag ? (
          <span key={f.names} role="img" aria-label={f.names} title={f.names}>
            {f.flag}
          </span>
        ) : (
          <span key={f.names}>{f.names}</span>
        ),
      )}
    </span>
  );
}

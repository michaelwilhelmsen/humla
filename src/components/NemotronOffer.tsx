import { useEffect } from "react";
import { Check, Users, X } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { downloadProgress } from "../lib/diarizeEngine";
import type { DiarizeDownloadProgress } from "../lib/ipc";
import {
  acceptNemotronOffer,
  closeNemotronOffer,
  declineNemotronOffer,
  loadNemotronOffer,
  useNemotronOffer,
} from "../lib/nemotronOffer";
import { useHomeCard } from "./HomeCards";
import { ProgressTrack } from "./ui/ProgressTrack";

// Home's card offering an upgraded install the switch to Nemotron 3.
export function NemotronOffer() {
  const { t } = useLingui();
  const offer = useNemotronOffer((s) => s.offer);
  const shown = useHomeCard("speaker-labels", offer.stage !== "hidden");

  useEffect(() => {
    void loadNemotronOffer();
  }, []);

  if (!shown || offer.stage === "hidden") return null;

  if (offer.stage === "done") {
    return (
      <section className="home-offer" aria-label={t`Nemotron 3 speaker labels`}>
        <div className="home-offer-done" role="status">
          <Check size={16} strokeWidth={1.8} className="home-offer-icon" />
          <p>
            <Trans>Nemotron 3 is ready. New recordings get their speaker labels from it.</Trans>
          </p>
          <button
            type="button"
            className="nd-btn-icon-sm no-drag"
            onClick={closeNemotronOffer}
            aria-label={t`Close`}
          >
            <X size={14} />
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="home-offer" aria-labelledby="home-offer-heading">
      <h2 id="home-offer-heading">
        <Users size={16} strokeWidth={1.7} className="home-offer-icon" />
        <Trans>Make it clearer who said what</Trans>
      </h2>
      <p>
        <Trans>
          <strong>Nemotron 3</strong> is better at telling voices apart, especially when several
          people share a microphone.
        </Trans>
      </p>
      {offer.stage === "downloading" ? (
        <DownloadProgress fraction={offer.fraction} phase={offer.phase} />
      ) : (
        <>
          <p className="home-offer-meta">
            <Trans>One-time setup: 193 MB download and about 2 minutes to prepare.</Trans>
          </p>
          {offer.error && (
            <p className="home-offer-error" role="alert">
              {offer.error}
            </p>
          )}
          <div className="home-offer-actions">
            <button
              type="button"
              className="nd-btn nd-btn-primary no-drag"
              onClick={() => void acceptNemotronOffer()}
            >
              <Trans>Upgrade speaker labels</Trans>
            </button>
            <button
              type="button"
              className="nd-btn no-drag"
              onClick={() => void declineNemotronOffer()}
            >
              <Trans>Not now</Trans>
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function DownloadProgress({
  fraction,
  phase,
}: {
  fraction: number;
  phase: DiarizeDownloadProgress["phase"] | null;
}) {
  const { label, value } = downloadProgress(phase, fraction);
  return (
    <div className="home-offer-progress">
      <p className="home-offer-meta" aria-live="polite">
        {label}
      </p>
      <ProgressTrack value={value} label={label} />
    </div>
  );
}

import { useEffect, useState } from "react";
import { templatePath } from "../router";
import { Link } from "../router-react";
import {
  formatEntryKind,
  formatOptionalSettings,
  formatSetupLabel,
  formatStepCount,
  hasKeyConflicts,
} from "./template-card-labels";
import { fetchTemplates, type PipelineTemplateCard } from "./templates-api";

type GalleryState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ok"; cards: PipelineTemplateCard[] };

/**
 * Refetches whenever `refreshToken` changes, so a card's conflict badge
 * follows the builder directory (App passes the live snapshot's timestamp).
 */
function useTemplateCards(refreshToken: string | null): GalleryState {
  const [state, setState] = useState<GalleryState>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const cards = await fetchTemplates(controller.signal);
        setState({ status: "ok", cards });
      } catch (error) {
        if (controller.signal.aborted) return;
        setState({
          status: "error",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    })();
    return () => {
      controller.abort();
    };
  }, [refreshToken]);

  return state;
}

function TemplateCard({ card }: { card: PipelineTemplateCard }) {
  const optionalSettings = formatOptionalSettings(card.parameters);
  return (
    <li>
      <Link href={templatePath(card.key)} className="studio-template-card">
        <h2 className="studio-template-card-name">{card.name}</h2>
        <p className="studio-template-card-summary">{card.pitch}</p>
        <div className="studio-template-card-meta">
          <span>{formatEntryKind(card)}</span>
          <span>{formatStepCount(card)}</span>
          <span>{formatSetupLabel(card.parameters)}</span>
        </div>
        {optionalSettings ? (
          <p className="studio-template-card-optional">{optionalSettings}</p>
        ) : null}
        {hasKeyConflicts(card) ? (
          <span className="studio-template-card-conflict">
            {`Already used; writes ${card.conflicts.nextBaseKey}`}
          </span>
        ) : null}
      </Link>
    </li>
  );
}

/** `/library`: one card per `@scarn/sdk/library` entry the studio can write. */
export function TemplateGallery({
  refreshToken,
}: {
  refreshToken: string | null;
}) {
  const state = useTemplateCards(refreshToken);

  if (state.status === "loading") {
    return <p className="studio-status">Loading the library…</p>;
  }
  if (state.status === "error") {
    return <p className="studio-status studio-status-error">{state.message}</p>;
  }
  if (state.cards.length === 0) {
    return <p className="studio-status">No library entries available.</p>;
  }
  return (
    <ul className="studio-template-grid">
      {state.cards.map((card) => (
        <TemplateCard key={card.key} card={card} />
      ))}
    </ul>
  );
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  builderDraftListSchema,
  builderDraftSchema,
  type BuilderDraft,
  type BuilderDraftSummary,
} from "@scarn/core/pipeline-definitions/builder/contracts/builder-bundle-contracts";
import { parseApiError } from "@/app/_lib/api-error";
import { unwrapTreatyResponse } from "@/app/_lib/scarn-treaty";
import type { BuilderBundle } from "./rename-bundle-key";
import { saveFailureMessage } from "./builder-save-state";
import {
  builderSessionApi,
  toLoadedDraft,
  type BuilderLatestDraft,
  type BuilderSave,
} from "./use-builder-session";

/** An older draft shown read-only in place of the latest. */
export type BuilderViewedDraft = {
  number: number;
  /** Null while it loads, or when it has no pipeline to show. */
  bundle: BuilderBundle | null;
  draft: BuilderDraft | null;
  latest: BuilderLatestDraft | null;
  loading: boolean;
  restoring: boolean;
  error: string | null;
};

export type BuilderDrafts = {
  /** The session's drafts, oldest first. */
  history: BuilderDraftSummary[];
  /** Drafts Restore made here, by their number: the draft each restored. */
  restored: Record<number, number>;
  viewing: BuilderViewedDraft | null;
  view: (number: number) => void;
  back: () => void;
  restore: () => void;
};

/**
 * A builder session's draft history (decision 21): the drafts, read again
 * whenever the latest draft's number changes; View shows one older draft
 * read-only in place of the latest; Restore saves the viewed draft's
 * bundle again as the newest draft and goes back to the latest. History is
 * never rewritten.
 */
export function useBuilderDrafts(
  projectId: string,
  sessionId: string,
  save: BuilderSave,
): BuilderDrafts {
  const [history, setHistory] = useState<BuilderDraftSummary[]>([]);
  const [restored, setRestored] = useState<Record<number, number>>({});
  const [viewing, setViewing] = useState<BuilderViewedDraft | null>(null);
  const viewed = useRef<number | null>(null);
  const latestNumber = save.latest?.number ?? null;
  const { reload } = save;

  useEffect(() => {
    let cancelled = false;
    unwrapTreatyResponse(builderSessionApi(projectId, sessionId).drafts.get())
      .then((data) => {
        if (!cancelled) setHistory(builderDraftListSchema.parse(data));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [projectId, sessionId, latestNumber]);

  const back = useCallback(() => {
    viewed.current = null;
    setViewing(null);
  }, []);

  const view = useCallback(
    (number: number) => {
      if (number === latestNumber) {
        back();
        return;
      }
      viewed.current = number;
      setViewing({
        number,
        bundle: null,
        draft: null,
        latest: null,
        loading: true,
        restoring: false,
        error: null,
      });
      unwrapTreatyResponse(
        builderSessionApi(projectId, sessionId).drafts({ number }).get(),
      )
        .then((data) => {
          if (viewed.current !== number) return;
          const draft = builderDraftSchema.parse(data);
          const loaded = toLoadedDraft(draft);
          setViewing((current) =>
            current?.number === number
              ? {
                  ...current,
                  draft,
                  bundle: loaded.shown?.bundle ?? null,
                  latest: loaded.latest,
                  loading: false,
                }
              : current,
          );
        })
        // eslint-disable-next-line local/no-unknown-parameter-type
        .catch((error: unknown) => {
          if (viewed.current !== number) return;
          setViewing((current) =>
            current?.number === number
              ? {
                  ...current,
                  loading: false,
                  error: parseApiError(
                    error,
                    `Couldn't load draft ${String(number)}.`,
                  ),
                }
              : current,
          );
        });
    },
    [projectId, sessionId, latestNumber, back],
  );

  const restore = useCallback(() => {
    const draft = viewing?.draft;
    if (!viewing || !draft || viewing.restoring) return;
    const from = draft.number;
    setViewing({ ...viewing, restoring: true, error: null });
    unwrapTreatyResponse(
      builderSessionApi(projectId, sessionId).drafts.post(draft.bundle),
    )
      .then(async () => {
        const number = await reload();
        if (number !== null) {
          setRestored((current) => ({ ...current, [number]: from }));
        }
        if (viewed.current === from) back();
      })
      // eslint-disable-next-line local/no-unknown-parameter-type
      .catch((error: unknown) => {
        setViewing((current) =>
          current?.number === from
            ? { ...current, restoring: false, error: saveFailureMessage(error) }
            : current,
        );
      });
  }, [projectId, sessionId, viewing, reload, back]);

  return { history, restored, viewing, view, back, restore };
}

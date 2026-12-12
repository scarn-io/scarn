"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import {
  builderSessionDraftsSchema,
  saveBuilderDraftsResultSchema,
  saveBuilderSessionResultSchema,
  type BuilderDraft,
  type BuilderSessionDrafts,
} from "@scarn/core/pipeline-definitions/builder/contracts/builder-bundle-contracts";
import {
  apiErrorCode,
  apiErrorMeta,
  apiErrorStatus,
  parseApiError,
} from "@/app/_lib/api-error";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { unwrapTreatyResponse } from "@/app/_lib/scarn-treaty";
import {
  isBundlePartKind,
  renameBundleKey,
  type BuilderBundle,
  type BundlePartKind,
} from "./rename-bundle-key";
import type { BuilderStarter } from "./use-builder-starters";

/** What Save left in place: the pipeline, whether the automation is on, and the drafts' warnings. */
export type BuilderSaveResult = {
  pipeline: { id: string } | null;
  automation: { enabled: boolean } | null;
  warnings: string[];
};

export type BuilderSaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "conflict"; kind: BundlePartKind; key: string; message: string }
  | { status: "error"; message: string }
  | { status: "saved"; result: BuilderSaveResult };

/** What each item of the shown bundle builds on: `null` creates its key. */
type Bases = {
  steps: Record<string, number | null>;
  pipeline: number | null;
  automation: number | null;
};

const NO_BASES: Bases = { steps: {}, pipeline: null, automation: null };

export type BuilderSessionLoad =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready" };

/** What the header says about the session's latest draft. */
export type BuilderLatestDraft = {
  number: number;
  machineName: string | null;
  provider: string | null;
  /** Save made this draft the session's saved state. */
  saved: boolean;
};

export type BuilderSave = {
  /** The bundle shown: the session's latest draft, or the starter's until it is drafted. */
  bundle: BuilderBundle | null;
  load: BuilderSessionLoad;
  /** Whether the session holds the bundle shown, so Save has something to save. */
  drafted: boolean;
  /** The session's latest draft as last read; null before its first. */
  latest: BuilderLatestDraft | null;
  state: BuilderSaveState;
  warnings: string[];
  save: () => void;
  rename: (to: string) => void;
  /**
   * Reads the session's latest draft again and shows it if it is new.
   * Resolves to its number when it is, else null.
   */
  reload: () => Promise<number | null>;
};

// eslint-disable-next-line local/no-unknown-parameter-type -- a caught error
function failedState(error: unknown): BuilderSaveState {
  const meta = apiErrorMeta(error);
  const kind = meta?.["kind"];
  const key = meta?.["key"];
  if (
    apiErrorStatus(error) === 409 &&
    apiErrorCode(error)?.endsWith("_EXISTS") === true &&
    typeof kind === "string" &&
    isBundlePartKind(kind) &&
    typeof key === "string"
  ) {
    return {
      status: "conflict",
      kind,
      key,
      message: parseApiError(
        error,
        `A ${kind} called ${key} already exists. Rename this one?`,
      ),
    };
  }
  return {
    status: "error",
    message: parseApiError(error, "Couldn't save. Try again."),
  };
}

/** Whether the saved bundle is running: its pipeline active and its automation, if any, enabled. */
export function isBundleOn(result: BuilderSaveResult): boolean {
  return result.pipeline !== null && result.automation?.enabled !== false;
}

const builderApi = (projectId: string) =>
  getBrowserScarnApiClient().api.projects({ projectId: parseUuidV7(projectId) })
    .builder;

/** What a failed draft or Save says: a key clash, a stale base, or another error. */
// eslint-disable-next-line local/no-unknown-parameter-type -- a caught error
export function saveFailureMessage(error: unknown): string {
  const failed = failedState(error);
  return failed.status === "conflict" || failed.status === "error"
    ? failed.message
    : "Couldn't save. Try again.";
}

export const builderSessionApi = (projectId: string, sessionId: string) =>
  builderApi(projectId).sessions({ sessionId: parseUuidV7(sessionId) });

type LoadedDraft = {
  latest: BuilderLatestDraft;
  /** Null for a draft without a pipeline, which the graph can't show. */
  shown: { bundle: BuilderBundle; bases: Bases } | null;
};

/** The session's latest draft, as a bundle with each item's base. */
async function loadLatestDraft(
  projectId: string,
  sessionId: string,
): Promise<LoadedDraft | null> {
  const { draft }: BuilderSessionDrafts = builderSessionDraftsSchema.parse(
    await unwrapTreatyResponse(
      builderSessionApi(projectId, sessionId).drafts.latest.get(),
    ),
  );
  return draft ? toLoadedDraft(draft) : null;
}

/** A draft as the graph shows it: its bundle, each item's base apart. */
export function toLoadedDraft(draft: BuilderDraft): LoadedDraft {
  const latest: BuilderLatestDraft = {
    number: draft.number,
    machineName: draft.machineName,
    provider: draft.provider,
    saved: draft.saved,
  };
  const pipeline = draft.bundle.pipeline;
  if (!pipeline) return { latest, shown: null };
  const { automation } = draft.bundle;
  return {
    latest,
    shown: {
      bundle: {
        steps: draft.bundle.steps
          .map(({ base, ...step }) => {
            void base;
            return step;
          })
          .sort((a, b) => a.key.localeCompare(b.key)),
        pipeline: pipeline.document,
        automation: automation?.document ?? null,
      },
      bases: {
        steps: Object.fromEntries(
          draft.bundle.steps.map((step) => [step.key, step.base]),
        ),
        pipeline: pipeline.base,
        automation: automation?.base ?? null,
      },
    },
  };
}

function starterBundle(starter: BuilderStarter): BuilderBundle {
  return {
    steps: starter.steps,
    pipeline: starter.pipeline,
    automation: starter.automation,
  };
}

/** `bases` after renaming one item: it now creates its new key. */
function renamedBases(
  bases: Bases,
  kind: BundlePartKind,
  from: string,
  to: string,
): Bases {
  if (kind === "pipeline") return { ...bases, pipeline: null };
  if (kind === "automation") return { ...bases, automation: null };
  const { [from]: removed, ...steps } = bases.steps;
  void removed;
  return { ...bases, steps: { ...steps, [to]: null } };
}

/**
 * A builder session (a designer chat) in the workspace: it loads the
 * session's latest draft and Saves the session. A session with no draft
 * shows nothing until its designer drafts one, unless it opened on a
 * starter whose keys clashed: that shows the starter and drafts it, which
 * reports the clash as a `conflict`; `rename` drafts the bundle under the
 * new key, and Save then saves it. `reload` reads the latest draft again
 * (the workspace calls it while a designer turn runs); a new draft
 * replaces the one shown and clears what the last Save said.
 */
export function useBuilderSession(
  projectId: string,
  sessionId: string,
  starter: BuilderStarter | null,
): BuilderSave {
  const [bundle, setBundle] = useState<BuilderBundle | null>(null);
  const [bases, setBases] = useState<Bases>(NO_BASES);
  const [load, setLoad] = useState<BuilderSessionLoad>({ status: "loading" });
  const [drafted, setDrafted] = useState(false);
  const [latest, setLatest] = useState<BuilderLatestDraft | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [state, setState] = useState<BuilderSaveState>({ status: "idle" });
  const shownNumber = useRef<number | null>(null);

  const show = useCallback((loaded: LoadedDraft): boolean => {
    setLatest(loaded.latest);
    if (
      shownNumber.current !== null &&
      loaded.latest.number <= shownNumber.current
    ) {
      return false;
    }
    shownNumber.current = loaded.latest.number;
    if (loaded.shown !== null) {
      setBundle(loaded.shown.bundle);
      setBases(loaded.shown.bases);
      setDrafted(true);
    }
    return true;
  }, []);

  const reload = useCallback(async (): Promise<number | null> => {
    try {
      const loaded = await loadLatestDraft(projectId, sessionId);
      if (loaded === null || !show(loaded)) return null;
      setState((current) =>
        current.status === "saving" ? current : { status: "idle" },
      );
      return loaded.latest.number;
    } catch {
      return null;
    }
  }, [projectId, sessionId, show]);

  const draft = useCallback(
    (body: BuilderBundle, bodyBases: Bases) => {
      setState({ status: "saving" });
      unwrapTreatyResponse(
        builderApi(projectId)
          .sessions({ sessionId: parseUuidV7(sessionId) })
          .drafts.post({
            steps: body.steps.map((step) => ({
              ...step,
              base: bodyBases.steps[step.key] ?? null,
            })),
            pipeline: { base: bodyBases.pipeline, document: body.pipeline },
            automation: body.automation
              ? { base: bodyBases.automation, document: body.automation }
              : null,
          }),
      )
        .then((data) => {
          const parsed = saveBuilderDraftsResultSchema.safeParse(data);
          if (!parsed.success) {
            setState({
              status: "error",
              message: "Received an invalid response",
            });
            return;
          }
          setDrafted(true);
          setWarnings(parsed.data.warnings);
          setState({ status: "idle" });
          void reload();
        })
        // eslint-disable-next-line local/no-unknown-parameter-type
        .catch((error: unknown) => {
          setState(failedState(error));
        });
    },
    [projectId, sessionId, reload],
  );

  useEffect(() => {
    let cancelled = false;
    setLoad({ status: "loading" });
    loadLatestDraft(projectId, sessionId)
      .then((loaded) => {
        if (cancelled) return;
        if (loaded !== null) {
          show(loaded);
          setLoad({ status: "ready" });
          return;
        }
        setLoad({ status: "ready" });
        if (starter === null) return;
        const shown = starterBundle(starter);
        setBundle(shown);
        setBases(NO_BASES);
        setDrafted(false);
        draft(shown, NO_BASES);
      })
      // eslint-disable-next-line local/no-unknown-parameter-type
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoad({
          status: "error",
          message: parseApiError(error, "Couldn't load this builder session."),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, sessionId, starter, draft, show]);

  const save = useCallback(() => {
    setState({ status: "saving" });
    unwrapTreatyResponse(
      builderApi(projectId)
        .sessions({ sessionId: parseUuidV7(sessionId) })
        .save.post(),
    )
      .then((data) => {
        const parsed = saveBuilderSessionResultSchema.safeParse(data);
        if (parsed.success) {
          setLatest((current) =>
            current === null ? current : { ...current, saved: true },
          );
        }
        setState(
          parsed.success
            ? {
                status: "saved",
                result: {
                  pipeline: parsed.data.pipeline,
                  automation: parsed.data.automation,
                  warnings,
                },
              }
            : { status: "error", message: "Received an invalid response" },
        );
      })
      // eslint-disable-next-line local/no-unknown-parameter-type
      .catch((error: unknown) => {
        setState(failedState(error));
      });
  }, [projectId, sessionId, warnings]);

  const rename = useCallback(
    (to: string) => {
      if (state.status !== "conflict" || bundle === null) return;
      const renamed = renameBundleKey(bundle, state.kind, state.key, to);
      const nextBases = renamedBases(bases, state.kind, state.key, to);
      setBundle(renamed);
      setBases(nextBases);
      setDrafted(false);
      draft(renamed, nextBases);
    },
    [state, bundle, bases, draft],
  );

  return {
    bundle,
    load,
    drafted,
    latest,
    state,
    warnings,
    save,
    rename,
    reload,
  };
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import {
  builderSessionDraftsSchema,
  saveBuilderDraftsResultSchema,
  type BuilderDraft,
  type BuilderDraftLibraryPick,
  type BuilderSessionDrafts,
} from "@scarn/core/pipeline-definitions/builder/contracts/builder-bundle-contracts";
import { saveBuilderSessionSetupResultSchema } from "@scarn/core/pipeline-definitions/builder/contracts/save-builder-session-contracts";
import { parseApiError } from "@/app/_lib/api-error";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { unwrapTreatyResponse } from "@/app/_lib/scarn-treaty";
import {
  renameBundleKey,
  type BuilderBundle,
  type BundlePartKind,
} from "./rename-bundle-key";
import {
  failedState,
  type BuilderSaveResult,
  type BuilderSaveState,
} from "./builder-save-state";
import {
  libraryOptionsIssues,
  type LibraryOptionsIssue,
} from "../library/library-options-issues";
import type { OpenableLibraryEntry } from "./use-library";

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
  /** The library pick that built this draft, if it is one. */
  libraryPick: BuilderDraftLibraryPick | null;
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
  /** The setup's base key: the latest draft's pick's, else the one Save will use. */
  baseKey: string | null;
  /**
   * Sets the base key: a pick's draft is picked again under it; otherwise
   * Save uses it for a new custom setup.
   */
  setBaseKey: (key: string) => void;
  /**
   * Picks the latest draft's library entry again with these options, as
   * the next draft. Resolves to the issues of a 422
   * `LIBRARY_OPTIONS_INVALID`, else null (another failure sets `state`).
   */
  setOptions: (options: AnyJsonObject) => Promise<LibraryOptionsIssue[] | null>;
  save: () => void;
  rename: (to: string) => void;
  /**
   * Reads the session's latest draft again and shows it if it is new.
   * Resolves to its number when it is, else null.
   */
  reload: () => Promise<number | null>;
};

/** Whether the saved bundle is running: its pipeline active and its automation, if any, enabled. */
export function isBundleOn(result: BuilderSaveResult): boolean {
  return result.pipeline !== null && result.automation?.enabled !== false;
}

const builderApi = (projectId: string) =>
  getBrowserScarnApiClient().api.projects({ projectId: parseUuidV7(projectId) })
    .builder;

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
    libraryPick: draft.libraryPick,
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

function starterBundle(starter: OpenableLibraryEntry): BuilderBundle | null {
  const { steps, pipeline, automation } = starter.bundle;
  if (pipeline === null) return null;
  return {
    steps: steps.map(({ base, ...step }) => {
      void base;
      return step;
    }),
    pipeline: pipeline.document,
    automation: automation?.document ?? null,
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
  starter: OpenableLibraryEntry | null,
): BuilderSave {
  const [bundle, setBundle] = useState<BuilderBundle | null>(null);
  const [bases, setBases] = useState<Bases>(NO_BASES);
  const [load, setLoad] = useState<BuilderSessionLoad>({ status: "loading" });
  const [drafted, setDrafted] = useState(false);
  const [latest, setLatest] = useState<BuilderLatestDraft | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [state, setState] = useState<BuilderSaveState>({ status: "idle" });
  const [customBaseKey, setCustomBaseKey] = useState<string | null>(null);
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
        const shown = starter === null ? null : starterBundle(starter);
        if (shown === null) return;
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

  const pick = latest?.libraryPick ?? null;
  const pipelineKey =
    typeof bundle?.pipeline["key"] === "string" ? bundle.pipeline["key"] : null;
  const baseKey = pick?.baseKey ?? customBaseKey ?? pipelineKey;

  const setBaseKey = useCallback(
    (key: string) => {
      if (pick === null) {
        setCustomBaseKey(key);
        setState({ status: "idle" });
        return;
      }
      setState({ status: "saving" });
      unwrapTreatyResponse(
        builderSessionApi(projectId, sessionId).drafts.post({
          entry: pick.entryRef,
          options: pick.options,
          baseKey: key,
        }),
      )
        .then(() => {
          setState({ status: "idle" });
          void reload();
        })
        // eslint-disable-next-line local/no-unknown-parameter-type
        .catch((error: unknown) => {
          setState(failedState(error));
        });
    },
    [pick, projectId, sessionId, reload],
  );

  const setOptions = useCallback(
    async (options: AnyJsonObject): Promise<LibraryOptionsIssue[] | null> => {
      if (pick === null) return null;
      setState({ status: "saving" });
      try {
        await unwrapTreatyResponse(
          builderSessionApi(projectId, sessionId).drafts.post({
            entry: pick.entryRef,
            options,
            baseKey: pick.baseKey,
          }),
        );
        setState({ status: "idle" });
        void reload();
        return null;
      } catch (error) {
        const issues = libraryOptionsIssues(error);
        setState(issues === null ? failedState(error) : { status: "idle" });
        return issues;
      }
    },
    [pick, projectId, sessionId, reload],
  );

  const save = useCallback(() => {
    setState({ status: "saving" });
    unwrapTreatyResponse(
      builderApi(projectId)
        .sessions({ sessionId: parseUuidV7(sessionId) })
        .save.post(
          pick === null && customBaseKey !== null
            ? { baseKey: customBaseKey }
            : {},
        ),
    )
      .then((data) => {
        const parsed = saveBuilderSessionSetupResultSchema.safeParse(data);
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
                  setup: { key: parsed.data.setup.key },
                },
              }
            : { status: "error", message: "Received an invalid response" },
        );
      })
      // eslint-disable-next-line local/no-unknown-parameter-type
      .catch((error: unknown) => {
        setState(failedState(error));
      });
  }, [projectId, sessionId, warnings, pick, customBaseKey]);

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
    baseKey,
    setBaseKey,
    setOptions,
    save,
    rename,
    reload,
  };
}

import type { LogStreamFilter } from "./log-viewer";

/** What the run page shows: a node's visit, or (no `?step=`) the landing visit. */
export type StepNavSelection =
  | { kind: "overview" }
  | {
      kind: "step";
      nodeId: string;
      /**
       * One visit of the node (a lane's visit, or one a rerun superseded).
       * `null` selects the node's default visit.
       */
      visitId: string | null;
    };

/**
 * URL-param parsing/href-building for `ExecutionDetailView`'s step selection
 * and step page (`?step=<nodeId>&visit=<visitId>`, then `?view=`, `?filter=`
 * and `?run=`), the Details drawer's `?details=run`, the rail's
 * `?rail=graph`, and the run attempt shown (`?attempt=N`; absent is the
 * latest).
 *
 * Selection and the step page's view live entirely in the URL — no local
 * `useState` — so every change is `router.replace`d and the resulting link
 * is copy-paste shareable
 * (`docs/demo-showcase-implementation-plan.md` Phase 2a).
 *
 * Old links keep working: `?details=<visitId>` (the drawer's Step tab) reads
 * as `?visit=<visitId>&view=io`, and `?focus=artifacts` as `?view=artifacts`
 * (see {@link normalizeLegacyStepParams}).
 *
 * `?visit=` selects one visit of the node (a lane's visit, or one superseded
 * by a rerun — `ExecutionStepItem.visits`). Absent means the node's default
 * visit: its latest current one.
 */

/**
 * The step page's tabs (`?view=`): Conversation (absent), Logs, Input &
 * output (`io`) and Artifacts.
 */
export type StepView = "conversation" | "logs" | "io" | "artifacts";

const STEP_VIEW_VALUES: readonly StepView[] = [
  "conversation",
  "logs",
  "io",
  "artifacts",
];

/** How the run rail shows its steps (`?rail=`). */
export type RailMode = "list" | "graph";

/** An absent or unrecognised `?rail=` is the List. */
export const parseRailParam = (searchParams: URLSearchParams): RailMode =>
  searchParams.get("rail") === "graph" ? "graph" : "list";

/** Switches the rail's mode, keeping every other param; `list` is written as absent. */
export const buildRailHref = (
  pathname: string,
  searchParams: URLSearchParams,
  mode: RailMode,
): string => {
  const next = new URLSearchParams(searchParams.toString());
  if (mode === "graph") next.set("rail", "graph");
  else next.delete("rail");
  const query = next.toString();
  return query.length > 0 ? `${pathname}?${query}` : pathname;
};

/**
 * An absent or unrecognised `?view=` is the Conversation view. Old links'
 * `?focus=artifacts` and `?details=<visitId>` read as Artifacts and Input &
 * output.
 */
export const parseStepView = (searchParams: URLSearchParams): StepView => {
  const view = normalizeLegacyStepParams(searchParams).get("view");
  return STEP_VIEW_VALUES.find((value) => value === view) ?? "conversation";
};

const LOG_FILTER_VALUES: readonly LogStreamFilter[] = [
  "all",
  "worker",
  "ai-server",
];

/** The Logs view's stream filter (`?filter=`); absent or unrecognised is `all`. */
export const parseLogFilter = (
  searchParams: URLSearchParams,
): LogStreamFilter =>
  LOG_FILTER_VALUES.find((value) => value === searchParams.get("filter")) ??
  "all";

/** A positive integer, or `null` for anything else. */
const parsePositiveInteger = (raw: string | null): number | null => {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

/**
 * `?run=<runNumber>`: which run of the visit's thread the Logs view shows.
 * `null` (absent or invalid) means the latest run.
 */
export const parseRunParam = (searchParams: URLSearchParams): number | null =>
  parsePositiveInteger(searchParams.get("run"));

/** A section a step link lands on (`buildStepFocusHref`): its Artifacts tab. */
export type FocusTarget = "artifacts";

/** `?details=run`: the Details drawer is open on the run's overview. */
export const RUN_DETAILS = "run";

/** Whether the Details drawer is open on the run's overview (`?details=run`). */
export const parseRunDetailsOpen = (searchParams: URLSearchParams): boolean =>
  searchParams.get("details") === RUN_DETAILS;

/**
 * Rewrites an old link's params as the step page's tabs: `?focus=artifacts`
 * becomes `?view=artifacts`, and `?details=<visitId>` (the drawer's former
 * Step tab) becomes `?visit=<visitId>&view=io`. The old param names the
 * section the link was opened on, so it wins over a `?view=` beside it.
 * `?details=run` (the drawer's Run tab) stays as it is.
 */
export const normalizeLegacyStepParams = (
  searchParams: URLSearchParams,
): URLSearchParams => {
  const next = new URLSearchParams(searchParams.toString());
  const focus = next.get("focus");
  const details = next.get("details");
  next.delete("focus");
  if (details !== RUN_DETAILS) next.delete("details");
  if (details && details !== RUN_DETAILS) {
    next.set("visit", details);
    next.set("view", "io");
  }
  if (focus === "artifacts") next.set("view", "artifacts");
  return next;
};

/**
 * An absent `?step=` parses as the overview; the view then lands on
 * `landingVisit` and pins it with {@link pinSelection} before any change.
 * An old link's `?details=<visitId>` selects that visit.
 */
export const parseExecutionDetailSelection = (
  searchParams: URLSearchParams,
): StepNavSelection => {
  const params = normalizeLegacyStepParams(searchParams);
  const nodeId = params.get("step");
  if (!nodeId) return { kind: "overview" };
  return {
    kind: "step",
    nodeId,
    visitId: params.get("visit") || null,
  };
};

/**
 * A visit named without its node: `?visit=`, or an old link's
 * `?details=<visitId>`, with no `?step=`. Only the run knows which node it
 * belongs to, so the view resolves it (`selectionForVisit`).
 */
export const parseUnplacedVisitId = (
  searchParams: URLSearchParams,
): string | null => {
  const params = normalizeLegacyStepParams(searchParams);
  if (params.get("step")) return null;
  return params.get("visit") || null;
};

/** What a link says about the attempt it opens; `attemptForLink` resolves it. */
export type AttemptLink = {
  /** `?attempt=`; `null` when absent or not a positive integer. */
  attempt: number | null;
  nodeId: string | null;
  /** The visit it names, with or without `?step=`, old links included. */
  visitId: string | null;
};

export const parseAttemptLink = (
  searchParams: URLSearchParams,
): AttemptLink => {
  const params = normalizeLegacyStepParams(searchParams);
  return {
    attempt: parsePositiveInteger(params.get("attempt")),
    nodeId: params.get("step") || null,
    visitId: params.get("visit") || null,
  };
};

/**
 * Writes the attempt shown into the params (`null`, the latest, as absent),
 * so a change made on an attempt the link only implied by its visit stays on
 * that attempt.
 */
export const pinAttempt = (
  searchParams: URLSearchParams,
  attempt: number | null,
): URLSearchParams => {
  const next = new URLSearchParams(searchParams.toString());
  if (attempt === null) next.delete("attempt");
  else next.set("attempt", String(attempt));
  return next;
};

/** The step page's own params, cleared whenever the selection changes. */
const STEP_PAGE_PARAMS = ["view", "filter", "run", "details", "focus"];

/**
 * Builds the href for a new step/overview selection. Selecting a step clears
 * the step page's params (`?view=`/`?filter=`/`?run=`/`?details=`, and an
 * old link's `?focus=`) left over from the previous step — a step picked from
 * the nav (rather than followed as a link) opens on its conversation with the
 * Details drawer closed; selecting the overview clears them too, along with `?step=`.
 * `?visit=` is set only when the selection names a visit and cleared
 * otherwise, so selecting a node can't leave a stale visit selection behind.
 */
export const buildSelectionHref = (
  pathname: string,
  searchParams: URLSearchParams,
  selection: StepNavSelection,
): string => {
  const next = new URLSearchParams(searchParams.toString());
  for (const param of STEP_PAGE_PARAMS) next.delete(param);
  if (selection.kind === "step") {
    next.set("step", selection.nodeId);
    if (selection.visitId !== null) {
      next.set("visit", selection.visitId);
    } else {
      next.delete("visit");
    }
  } else {
    next.delete("step");
    next.delete("visit");
  }
  const query = next.toString();
  return query.length > 0 ? `${pathname}?${query}` : pathname;
};

/**
 * Writes a step selection into the params without touching the step page's
 * own, so a page change made on the landed visit stays on it.
 */
export const pinSelection = (
  searchParams: URLSearchParams,
  selection: StepNavSelection,
): URLSearchParams => {
  const next = new URLSearchParams(searchParams.toString());
  if (selection.kind !== "step" || next.has("step")) return next;
  next.set("step", selection.nodeId);
  if (selection.visitId !== null) next.set("visit", selection.visitId);
  return next;
};

/** A change to the step page's params; omitted keys are left as they are. */
export type StepPagePatch = {
  view?: StepView;
  filter?: LogStreamFilter;
  /** `null` shows the latest run. */
  run?: number | null;
  /** Selects another visit of the node; `null` its default visit. */
  visit?: string | null;
  /** {@link RUN_DETAILS} opens the run's Details drawer; `null` closes it. */
  details?: typeof RUN_DETAILS | null;
};

/**
 * Patches the step page's params on the current selection. Defaults
 * (`conversation`, `all`, `null`) are written as an absent param. An old
 * link's params are rewritten first ({@link normalizeLegacyStepParams}).
 */
export const buildStepPageHref = (
  pathname: string,
  searchParams: URLSearchParams,
  patch: StepPagePatch,
): string => {
  const next = normalizeLegacyStepParams(searchParams);
  const write = (param: string, value: string | null) => {
    if (value === null) {
      next.delete(param);
    } else {
      next.set(param, value);
    }
  };
  if (patch.view !== undefined) {
    write("view", patch.view === "conversation" ? null : patch.view);
  }
  if (patch.filter !== undefined) {
    write("filter", patch.filter === "all" ? null : patch.filter);
  }
  if (patch.run !== undefined) {
    write("run", patch.run === null ? null : String(patch.run));
  }
  if (patch.visit !== undefined) {
    write("visit", patch.visit);
  }
  if (patch.details !== undefined) {
    write("details", patch.details);
  }
  const query = next.toString();
  return query.length > 0 ? `${pathname}?${query}` : pathname;
};

/**
 * Switches to another attempt (`null` is the latest) on the selection it
 * keeps (`selectionInAttempt`). The tab, the log filter, the drawer and the
 * rail stay; `?run=` counts the previous visit's runs, so it is cleared.
 */
export const buildAttemptHref = (
  pathname: string,
  searchParams: URLSearchParams,
  attempt: number | null,
  selection: StepNavSelection,
): string => {
  const next = pinAttempt(normalizeLegacyStepParams(searchParams), attempt);
  next.delete("run");
  if (selection.kind === "step") next.set("step", selection.nodeId);
  else next.delete("step");
  if (selection.kind === "step" && selection.visitId !== null) {
    next.set("visit", selection.visitId);
  } else {
    next.delete("visit");
  }
  const query = next.toString();
  return query.length > 0 ? `${pathname}?${query}` : pathname;
};

const splitHref = (href: string): [string, URLSearchParams] => {
  const [path = "", query = ""] = href.split("?");
  return [path, new URLSearchParams(query)];
};

/**
 * Builds a deep link that selects a step and opens one of its views, e.g.
 * `…/executions/<id>?step=reproduce` (Conversation) or
 * `…/executions/<id>?step=reproduce&view=logs`.
 *
 * Composed from the builders above so this module stays the single owner of
 * the param names — callers outside the execution detail view (e.g. the work
 * item detail page's "Latest run" card, or the project overview's guided
 * tour) never have to know them.
 */
export const buildStepViewHref = (
  pathname: string,
  searchParams: URLSearchParams,
  nodeId: string,
  view: StepView,
): string => {
  const [selectionPath, selectionParams] = splitHref(
    buildSelectionHref(pathname, searchParams, {
      kind: "step",
      nodeId,
      visitId: null,
    }),
  );
  return buildStepPageHref(selectionPath, selectionParams, { view });
};

/**
 * Builds a deep link that selects a step and opens the tab for a section,
 * e.g. `…/executions/<id>?step=reproduce&view=artifacts`.
 * For callers (like the guided tour's Playwright-trace card) that only care
 * about landing on a step's Artifacts.
 */
export const buildStepFocusHref = (
  pathname: string,
  searchParams: URLSearchParams,
  nodeId: string,
  focus: FocusTarget,
): string => buildStepViewHref(pathname, searchParams, nodeId, focus);

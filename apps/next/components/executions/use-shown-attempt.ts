"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { PipelineExecutionContract } from "@scarn/api/frontend-contracts";
import {
  buildAttemptHref,
  parseAttemptLink,
  pinAttempt,
} from "./execution-detail-params";
import {
  attemptForLink,
  selectedStepIn,
  selectionInAttempt,
  type SelectedStepRef,
} from "./run-attempt-selection";
import {
  attemptView,
  lastAttemptShowing,
  latestAttemptNumber,
  type AttemptView,
} from "./run-attempt-view";

type ShownAttempt = {
  run: PipelineExecutionContract;
  /** The URL's query it was worked out for. */
  search: string;
  shown: AttemptView;
  params: URLSearchParams;
  /** The page moved on to a new attempt that the URL doesn't show yet. */
  followed: boolean;
};

function attemptOfLink(
  run: PipelineExecutionContract,
  search: string,
): ShownAttempt {
  const link = new URLSearchParams(search);
  const shown = attemptView(run, attemptForLink(run, parseAttemptLink(link)));
  const params = shown.latest ? link : pinAttempt(link, shown.number);
  return { run, search, shown, params, followed: false };
}

/**
 * The latest attempt on the selection `before` had. The params change only
 * where they would show something else: they name the old attempt, a visit it
 * replaced or a step the new one hasn't reached, or a `?run=` of another visit.
 */
function followLatest(
  run: PipelineExecutionContract,
  before: ShownAttempt,
): ShownAttempt {
  const { search, params } = before;
  const shown = attemptView(run, latestAttemptNumber(run));
  const selected = selectedStepIn(before.shown.execution, params);
  const link = parseAttemptLink(params);
  const linkShowsIt =
    attemptForLink(run, link) === shown.number &&
    (link.nodeId === null ||
      shown.execution.visits.some((visit) => visit.nodeId === link.nodeId));
  const next = new URLSearchParams(
    linkShowsIt
      ? params
      : buildAttemptHref(
          "",
          params,
          null,
          selectionInAttempt(shown.execution, selected, before.shown.execution),
        ),
  );
  const nextVisit = selectedStepIn(shown.execution, next)?.visit;
  if (nextVisit?.id !== selected?.visit?.id) next.delete("run");
  return { run, search, shown, params: next, followed: true };
}

function resolveShown(
  held: ShownAttempt | null,
  run: PipelineExecutionContract,
  search: string,
): ShownAttempt {
  if (held?.run.id !== run.id) return attemptOfLink(run, search);
  if (held.run === run && held.search === search) return held;
  const before =
    held.search === search ? held : attemptOfLink(held.run, search);
  const latest = latestAttemptNumber(run);
  if (before.shown.latest && latest > before.shown.number) {
    return followLatest(run, before);
  }
  return before.followed
    ? { ...before, run, shown: attemptView(run, latest) }
    : attemptOfLink(run, search);
}

/**
 * The attempt the page shows, and the params to read the selection and build
 * every other href from: they name the attempt when it isn't the latest, so a
 * link that only implied it by its visit stays on it.
 *
 * A viewer on the latest attempt follows when a new one starts, also when
 * their link names the attempt or a visit the new one replaced; a viewer on
 * an earlier attempt stays there. The new attempt shows at once, and the URL
 * catches up.
 */
export function useShownAttempt(
  run: PipelineExecutionContract | null,
  searchParams: URLSearchParams,
): { shown: AttemptView | null; params: URLSearchParams } {
  const router = useRouter();
  const pathname = usePathname();
  const search = searchParams.toString();
  const [held, setHeld] = useState<ShownAttempt | null>(null);
  const current = run ? resolveShown(held, run, search) : null;
  if (current && current !== held) setHeld(current);

  const query = current?.followed ? current.params.toString() : null;
  const behind = query !== null && query !== search ? query : null;
  const replacedWith = useRef<string | null>(null);
  useEffect(() => {
    if (replacedWith.current === behind) return;
    replacedWith.current = behind;
    if (behind === null) return;
    router.replace(behind ? `${pathname}?${behind}` : pathname, {
      scroll: false,
    });
  }, [behind, pathname, router]);

  return {
    shown: current?.shown ?? null,
    params: current?.params ?? searchParams,
  };
}

/** Moving between a run's attempts. */
export function useAttemptNavigation({
  run,
  shown,
  params,
  pathname,
  selected,
}: {
  run: PipelineExecutionContract | null;
  shown: AttemptView | null;
  params: URLSearchParams;
  pathname: string;
  selected: SelectedStepRef | null;
}): {
  selectAttempt: (number: number) => void;
  /**
   * The params to open a visit with: they name the last attempt showing it
   * when the shown one doesn't. `null` is no visit in particular.
   */
  paramsShowing: (visitId: string | null) => URLSearchParams;
} {
  const router = useRouter();
  const latest = run ? latestAttemptNumber(run) : null;

  return {
    selectAttempt: (number) => {
      if (!run || !shown) return;
      router.replace(
        buildAttemptHref(
          pathname,
          params,
          number === latest ? null : number,
          selectionInAttempt(
            attemptView(run, number).execution,
            selected,
            shown.execution,
          ),
        ),
        { scroll: false },
      );
    },
    paramsShowing: (visitId) => {
      const visit = run?.visits.find((candidate) => candidate.id === visitId);
      const inView = shown?.execution.visits.some(
        (candidate) => candidate.id === visitId,
      );
      if (!run || !visit || inView) return params;
      const number = lastAttemptShowing(run, visit);
      return pinAttempt(params, number === latest ? null : number);
    },
  };
}

"use client";

import type {
  PipelineExecutionContract,
  PipelineVersionContract,
} from "@scarn/api/frontend-contracts";
import {
  useIsProjectMember,
  useProjectRoute,
} from "@/components/project-route-context";
import type { ProjectRun } from "@/components/runs/runs-api";
import { useProjectMembers } from "@/components/work-items/use-project-members";
import {
  attemptRunRow,
  attemptStartedBy,
  isRowOfRun,
} from "./run-attempt-options";
import type { AttemptView } from "./run-attempt-view";

/**
 * The run header's row for the attempt shown: the run's own on the latest,
 * unless it was read at another moment than the settled run on the page. An
 * earlier attempt has its own outcome and starter.
 */
export function useShownRunRow({
  row,
  run,
  shown,
  version,
  viewerUserId,
}: {
  row: ProjectRun | null;
  run: PipelineExecutionContract | null;
  shown: AttemptView | null;
  version: PipelineVersionContract | null;
  viewerUserId: string | null;
}): ProjectRun | null {
  const { projectId } = useProjectRoute();
  const isMember = useIsProjectMember();
  const starterId =
    run && shown && !shown.latest && shown.number > 1
      ? (run.attempts.find(({ number }) => number === shown.number)
          ?.startedByUserId ?? null)
      : null;
  const { members } = useProjectMembers(
    projectId,
    isMember && starterId !== null && starterId !== viewerUserId,
  );
  if (!row || !run || !shown) return row;
  if (shown.latest && isRowOfRun(row, run)) return row;
  const shownRow = attemptRunRow(row, shown.execution, version);
  return starterId === null
    ? shownRow
    : { ...shownRow, startedBy: attemptStartedBy(starterId, members) };
}

"use client";

/**
 * The step page's Artifacts tab (`?view=artifacts`): the artifacts of the
 * task a settled visit's result came from, at the page's full width.
 */

import { Box } from "@mui/material";
import type { NodeVisitContract } from "@scarn/api/frontend-contracts";
import { ExecutionArtifactsSection } from "./execution-artifacts-section";
import type { TaskRunArtifactsData } from "./use-task-run-artifacts";
import { latestVisitTask } from "./visit-status";

/**
 * The task whose artifacts a visit shows, once the visit has settled; `null`
 * while it runs or when it ran no task.
 */
export function visitArtifactTaskId(visit: NodeVisitContract): string | null {
  const isSettled = visit.status !== "active" && visit.status !== "waiting";
  if (!isSettled) return null;
  return visit.resultTaskId ?? latestVisitTask(visit)?.taskId ?? null;
}

/**
 * A settled visit's artifacts; nothing before it settles. `data` is the
 * host's own `useTaskRunArtifacts` for the same task, so the tab's count and
 * body share one fetch.
 */
export function StepArtifactsTab({
  visit,
  data,
}: {
  visit: NodeVisitContract;
  data?: TaskRunArtifactsData;
}) {
  const artifactTaskId = visitArtifactTaskId(visit);
  if (artifactTaskId === null) return null;
  return (
    <Box
      component="section"
      sx={{ flex: "1 0 auto", px: { xs: 1.5, md: 3 }, py: 3 }}
    >
      <ExecutionArtifactsSection taskRunId={artifactTaskId} data={data} />
    </Box>
  );
}

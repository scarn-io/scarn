"use client";

/**
 * The step page's Input & output tab (`?view=io`): the visit's input (and its
 * Task's input), then its result or a wait's resolution, then its error.
 * Input and output sit side by side from `lg` up and stack below it. A routed
 * step visit adds its Route section (with Overrule) underneath. Timing, Tasks,
 * branch and the raw routing record are in the step's `⋯` menu
 * (`StepActionsMenu`).
 */

import { Box, Stack } from "@mui/material";
import type { NodeVisitContract } from "@scarn/api/frontend-contracts";
import { JsonBlock } from "./json-block";
import { RouteSection } from "./overrule-route-section";
import { Muted, Section } from "./step-details-parts";
import { useSelectedTaskRun } from "./use-selected-task-run";
import { latestVisitTask } from "./visit-status";

export function StepIoTab({ visit }: { visit: NodeVisitContract }) {
  const latestTask = latestVisitTask(visit);
  const { taskRun } = useSelectedTaskRun(
    latestTask?.taskId ?? null,
    latestTask ? `${latestTask.status}:${latestTask.completedAt ?? ""}` : null,
  );
  const isSettled = visit.status !== "active" && visit.status !== "waiting";
  const hasOutput = visit.nodeKind !== "succeed" && visit.nodeKind !== "fail";

  return (
    <Box
      component="section"
      sx={{ flex: "1 0 auto", px: { xs: 1.5, md: 3 }, py: 3 }}
    >
      <Stack spacing={4}>
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "repeat(2, minmax(0, 1fr))" },
            gap: 4,
            alignItems: "start",
          }}
        >
          <Stack spacing={4} sx={{ minWidth: 0 }}>
            <Section title="Input">
              <JsonBlock value={visit.input} />
            </Section>
            {taskRun && visit.nodeKind === "step" ? (
              <Section title="Task input">
                <JsonBlock value={taskRun.inputJson} />
              </Section>
            ) : null}
          </Stack>
          {hasOutput || visit.error ? (
            <Stack spacing={4} sx={{ minWidth: 0 }}>
              {hasOutput ? (
                <Section
                  title={visit.nodeKind === "wait" ? "Resolution" : "Result"}
                >
                  {isSettled ? (
                    <JsonBlock value={visit.result} />
                  ) : (
                    <Muted>Available when the visit finishes.</Muted>
                  )}
                </Section>
              ) : null}
              {visit.error ? (
                <Section title="Error" tone="error">
                  <JsonBlock value={visit.error} />
                </Section>
              ) : null}
            </Stack>
          ) : null}
        </Box>
        <RouteSection visit={visit} />
      </Stack>
    </Box>
  );
}

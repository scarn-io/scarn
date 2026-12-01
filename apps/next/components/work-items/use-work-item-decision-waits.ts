"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import {
  parseUuidV7,
  workItemDecisionWaitSchema,
  type PipelineExecutionSummaryContract,
  type WorkItemDecisionWaitContract,
} from "@scarn/api/frontend-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { unwrapTreatyResponse } from "@/app/_lib/scarn-treaty";

export type DecisionWait = {
  execution: PipelineExecutionSummaryContract;
  visit: { id: string } & Pick<
    WorkItemDecisionWaitContract,
    "nodeId" | "actions"
  >;
};

const decisionWaitsSchema = z.array(workItemDecisionWaitSchema);

/**
 * The decision waits open on a work item's runs, read in one request from
 * `GET /work-items/:workItemId/decision-waits` and matched to the listed runs
 * waiting on a decision. Re-reads when the set of those runs or their
 * statuses change.
 */
export function useWorkItemDecisionWaits(
  workItemId: string,
  executions: readonly PipelineExecutionSummaryContract[],
): DecisionWait[] {
  const apiClient = useMemo(() => getBrowserScarnApiClient(), []);
  const waiting = useMemo(
    () =>
      executions.filter(
        (execution) =>
          execution.status === "waiting" && execution.waitingFor === "decision",
      ),
    [executions],
  );
  const key = waiting
    .map((execution) => `${execution.id}:${execution.updatedAt}`)
    .join(",");
  const [waits, setWaits] = useState<DecisionWait[]>([]);
  const waitingRef = useRef(waiting);
  waitingRef.current = waiting;

  useEffect(() => {
    const waiting = waitingRef.current;
    if (key === "" || waiting.length === 0) {
      setWaits([]);
      return;
    }
    let cancelled = false;
    const executionsById = new Map(
      waiting.map((execution) => [execution.id, execution]),
    );
    void unwrapTreatyResponse(
      apiClient.api["work-items"]({
        workItemId: parseUuidV7(workItemId),
      })["decision-waits"].get(),
    )
      .then((data) => {
        const parsed = decisionWaitsSchema.safeParse(data);
        if (!parsed.success) return [];
        return parsed.data.flatMap((wait) => {
          const execution = executionsById.get(wait.pipelineExecutionId);
          return execution
            ? [
                {
                  execution,
                  visit: {
                    id: wait.visitId,
                    nodeId: wait.nodeId,
                    actions: wait.actions,
                  },
                },
              ]
            : [];
        });
      })
      .catch(() => [])
      .then((next) => {
        if (!cancelled) setWaits(next);
      });
    return () => {
      cancelled = true;
    };
  }, [apiClient, key, workItemId]);

  return waits;
}

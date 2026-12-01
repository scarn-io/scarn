/**
 * A work item's decision waits come from one request for the work item,
 * matched to the listed runs that wait on a decision.
 */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { PipelineExecutionSummaryContract } from "@scarn/api/frontend-contracts";
import { installDom } from "@/tests/support/install-dom";

const workItemId = "019e9a92-b432-73e8-9341-3519156fa901";
const waitingRunId = "019e9a92-b432-73e8-9341-3519156fa902";
const otherRunId = "019e9a92-b432-73e8-9341-3519156fa903";
const visitId = "019e9a92-b432-73e8-9341-3519156fa904";
const otherVisitId = "019e9a92-b432-73e8-9341-3519156fa905";

const requests: string[] = [];

const wait = (pipelineExecutionId: string, id: string) => ({
  pipelineExecutionId,
  visitId: id,
  nodeId: "review",
  title: null,
  actions: [{ key: "approve", label: "Approve", body: "optional" }],
  waitingSince: "2026-06-01T09:00:00.000Z",
});

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      "work-items": ({ workItemId: id }: { workItemId: string }) => ({
        "decision-waits": {
          get: () => {
            requests.push(id);
            return Promise.resolve({
              data: [
                wait(waitingRunId, visitId),
                wait(otherRunId, otherVisitId),
              ],
              error: null,
            });
          },
        },
      }),
    },
  }),
}));

const { cleanup, renderHook, waitFor } = await import("@testing-library/react");
const { useWorkItemDecisionWaits } =
  await import("./use-work-item-decision-waits");

const summary = (
  id: string,
  status: string,
  waitingFor: string | null,
): PipelineExecutionSummaryContract =>
  ({
    id,
    status,
    waitingFor,
    updatedAt: "2026-06-01T09:00:00.000Z",
  }) as unknown as PipelineExecutionSummaryContract;

describe("useWorkItemDecisionWaits", () => {
  beforeEach(() => {
    requests.length = 0;
    installDom();
  });

  afterEach(() => {
    cleanup();
  });

  test("reads the work item's decision waits once and keeps the listed waiting runs'", async () => {
    const waiting = summary(waitingRunId, "waiting", "decision");
    const { result } = renderHook(() =>
      useWorkItemDecisionWaits(workItemId, [
        waiting,
        summary(otherRunId, "running", null),
      ]),
    );

    await waitFor(() => {
      expect(result.current).toHaveLength(1);
    });
    expect(requests).toEqual([workItemId]);
    expect(result.current[0]).toEqual({
      execution: waiting,
      visit: {
        id: visitId,
        nodeId: "review",
        actions: [{ key: "approve", label: "Approve", body: "optional" }],
      },
    });
  });

  test("makes no request while no run waits on a decision", async () => {
    const { result } = renderHook(() =>
      useWorkItemDecisionWaits(workItemId, [
        summary(waitingRunId, "waiting", "reply"),
      ]),
    );

    await Bun.sleep(20);
    expect(requests).toEqual([]);
    expect(result.current).toEqual([]);
  });
});

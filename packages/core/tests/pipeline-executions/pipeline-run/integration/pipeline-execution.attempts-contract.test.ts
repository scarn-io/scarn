/**
 * Run attempts in the API contract (ADR 0044): a run lists every attempt, the
 * latest one read from the run itself and earlier ones as they ended.
 */
import { beforeAll, describe, expect } from "bun:test";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { serialTest } from "tests/utils";
import {
  createAttemptHarness,
  kept,
  SECOND_AT,
  SETTLED_AT,
  STARTED_AT,
  supersededInTwo,
  takeBoth,
} from "./attempt-test-support";

describe("pipeline execution attempts contract", () => {
  const h = createAttemptHarness("pipeline-run-attempts-contract");
  const { harness, completeNext, startLeftOnlyRun } = h;

  type Run = Awaited<ReturnType<typeof harness.getRun>>;

  beforeAll(async () => {
    await harness.setUp();
  });

  /** The run's own lane groups and lanes, as an attempt shows them. */
  const lanesOf = (run: Run) => ({
    laneGroups: Object.fromEntries(
      run.laneGroups.map((group) => [
        group.id,
        { status: group.status, laneCount: group.laneCount },
      ]),
    ),
    lanes: Object.fromEntries(
      run.lanes.map((lane) => [
        lane.id,
        {
          status: lane.status,
          arrivedAtNodeId: lane.arrivedAtNodeId,
          arrivalArgs: lane.arrivalArgs,
          arrivedFromVisitId: lane.arrivedFromVisitId,
          arrivalTransition: lane.arrivalTransition,
          mergedIntoVisitId: lane.mergedIntoVisitId,
        },
      ]),
    ),
  });

  /** How the run stands now, as its latest attempt shows it. */
  const outcomeOf = (run: Run) => ({
    status: run.runStatus,
    endNodeId: run.endNodeId,
    error: run.error,
    output: run.output,
    cancelledByUserId: run.cancelledByUserId,
    completedAt: run.completedAt,
    ...lanesOf(run),
  });

  const visitAttemptsOf = (run: Run) =>
    run.visits.map((visit) => ({
      nodeId: visit.nodeId,
      status: visit.status,
      attemptNumber: visit.attemptNumber,
      supersededInAttempt: visit.supersededInAttempt,
      statusBeforeSuperseded: visit.statusBeforeSuperseded,
    }));

  const firstAttempt = () => ({
    number: 1,
    kind: "start" as const,
    fromVisitId: null,
    startedByUserId: harness.requireSetup().userId,
    startedAt: STARTED_AT,
  });

  const listedAttemptNumber = async (
    workItemId: string,
    executionId: UuidV7,
  ) => {
    const listed = await harness.apiClient.api["pipeline-executions"].get({
      query: {
        projectId: harness.requireSetup().projectId,
        workItemId,
      },
      headers: h.headers(),
    });
    expect(listed.error).toBeNull();
    return listed.data?.items.find((item) => item.id === executionId)
      ?.attemptNumber;
  };

  const versionTag = async (executionId: UuidV7) => {
    const response = await harness.apiClient.api["pipeline-executions"]({
      pipelineExecutionId: executionId,
    }).get({ headers: h.headers() });
    expect(response.status).toBe(200);
    return new Headers(response.headers).get("etag");
  };

  serialTest(
    "a run with one attempt lists it from the run, with no stored row",
    async () => {
      harness.setTime(STARTED_AT);
      const { executionId, workItemId } = await harness.startRun(
        h.forkDocument(),
      );
      const active = await harness.getRun(executionId);
      expect(active.attemptNumber).toBe(1);
      expect(active.attempts).toEqual([
        { ...firstAttempt(), ...outcomeOf(active) },
      ]);
      expect(active.attempts[0]).toMatchObject({
        status: "active",
        completedAt: null,
      });

      await completeNext(workItemId, { left: true, right: false });
      harness.setTime(SETTLED_AT);
      await completeNext(workItemId);

      const settled = await harness.getRun(executionId);
      expect(settled.lanes).not.toEqual([]);
      expect(settled.attempts).toEqual([
        { ...firstAttempt(), ...outcomeOf(settled) },
      ]);
      expect(settled.attempts[0]).toMatchObject({
        status: "succeeded",
        completedAt: SETTLED_AT,
      });
      for (const visit of settled.visits) {
        expect(visit).toMatchObject({ attemptNumber: 1, ...kept });
      }
      expect((await h.storedRun(executionId)).attempts).toEqual([]);
      expect(await listedAttemptNumber(workItemId, executionId)).toBe(1);
    },
    30_000,
  );

  serialTest(
    "a re-run failed run lists attempt 1 as it failed and attempt 2 from the run",
    async () => {
      harness.setTime(STARTED_AT);
      const { executionId, workItemId } = await harness.startRun(
        h.forkDocument(),
      );
      await completeNext(workItemId, { left: true, right: true });
      harness.setTime(SETTLED_AT);
      await harness.complete(
        await harness.claimOne(workItemId),
        "failed",
        null,
        { message: "boom" },
      );
      const settled = await harness.getRun(executionId);
      expect(settled.error).not.toBeNull();
      expect(settled.lanes.map((lane) => lane.status)).toEqual([
        "failed",
        "cancelled",
      ]);
      const pick = harness.visitOf(settled, "pick");
      const member = await h.addMember("write");
      const tagBefore = await versionTag(executionId);
      expect(tagBefore).not.toBeNull();

      harness.setTime(SECOND_AT);
      const sent = await h.rerun(executionId, pick.id, member.headers);
      expect(sent.error).toBeNull();

      const run = await harness.getRun(executionId);
      expect(run.attemptNumber).toBe(2);
      expect(run.attempts).toEqual([
        { ...firstAttempt(), ...outcomeOf(settled) },
        {
          number: 2,
          kind: "rerun",
          fromVisitId: pick.id,
          startedByUserId: member.userId,
          startedAt: SECOND_AT,
          ...outcomeOf(run),
        },
      ]);
      expect(run.attempts[1]).toMatchObject({
        status: "active",
        error: null,
        completedAt: null,
      });
      expect(visitAttemptsOf(run)).toEqual([
        { nodeId: "pick", ...supersededInTwo("succeeded") },
        { nodeId: "left", ...supersededInTwo("failed") },
        { nodeId: "right", ...supersededInTwo("cancelled") },
        { nodeId: "pick", status: "active", attemptNumber: 2, ...kept },
      ]);
      expect(await listedAttemptNumber(workItemId, executionId)).toBe(2);
      expect(await versionTag(executionId)).not.toBe(tagBefore);
    },
    30_000,
  );

  serialTest(
    "a lane an overrule adds is in attempt 2 and missing from attempt 1",
    async () => {
      const { executionId, settled, group, lane, pick } =
        await startLeftOnlyRun();

      harness.setTime(SECOND_AT);
      expect(
        (await h.overrule(executionId, pick.id, takeBoth)).error,
      ).toBeNull();

      const run = await harness.getRun(executionId);
      const [first, second] = run.attempts;
      expect(first).toMatchObject({ number: 1, ...outcomeOf(settled) });
      expect(Object.keys(first?.lanes ?? {})).toEqual([lane.id]);
      expect(first?.laneGroups).toEqual({
        [group.id]: { status: "merged", laneCount: 1 },
      });
      expect(second).toMatchObject({
        number: 2,
        kind: "overrule",
        fromVisitId: pick.id,
        ...outcomeOf(run),
      });
      expect(Object.keys(second?.lanes ?? {})).toHaveLength(2);
      expect(second?.laneGroups).toEqual({
        [group.id]: { status: "open", laneCount: 2 },
      });
    },
    30_000,
  );
});

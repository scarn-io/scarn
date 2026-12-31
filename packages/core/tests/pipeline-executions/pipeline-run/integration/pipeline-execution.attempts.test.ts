/**
 * Run attempts through the API (ADR 0044): a person re-running, steering or
 * overruling a settled run saves its next attempt, and the previous
 * attempt's row keeps how that one ended.
 */
import { beforeAll, describe, expect } from "bun:test";
import type { PipelineDocument } from "@scarn/shared-core/pipelines";
import { serialTest } from "tests/utils";
import {
  createAttemptHarness,
  kept,
  SECOND_AT,
  SECOND_SETTLED_AT,
  SETTLED_AT,
  STARTED_AT,
  supersededInTwo,
  takeBoth,
  THIRD_AT,
} from "./attempt-test-support";

describe("pipeline execution attempts", () => {
  const h = createAttemptHarness("pipeline-run-attempts-api");
  const { harness, completeNext, startLeftOnlyRun } = h;

  beforeAll(async () => {
    await harness.setUp();
  });

  /** One step whose result is the run's output. */
  const outputDocument = (): PipelineDocument => ({
    schemaVersion: 1,
    key: harness.uniqueKey("attempts-output"),
    outputSchema: {
      type: "object",
      properties: { reply: { type: "string" } },
      required: ["reply"],
      additionalProperties: false,
    },
    start: { to: "answer" },
    nodes: {
      answer: {
        kind: "step",
        step: harness.requireSetup().stepKey,
        next: { routes: [{ to: "done", args: { reply: "result.summary" } }] },
      },
      done: { kind: "succeed" },
    },
  });

  serialTest(
    "re-running a failed run saves attempt 2 and how attempt 1 failed, lanes included",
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
      const before = await h.storedRun(executionId);
      expect(before.run).toMatchObject({ attemptNumber: 1, status: "failed" });
      expect(before.run.errorJson).not.toBeNull();
      expect(before.attempts).toEqual([]);
      const [group] = settled.laneGroups;
      if (!group) {
        throw new Error("Expected pick to spawn a lane group");
      }
      expect(settled.lanes.map((lane) => lane.status)).toEqual([
        "failed",
        "cancelled",
      ]);
      const pick = harness.visitOf(settled, "pick");
      const member = await h.addMember("write");

      harness.setTime(SECOND_AT);
      const sent = await h.rerun(executionId, pick.id, member.headers);

      expect(sent.error).toBeNull();
      const after = await h.storedRun(executionId);
      expect(after.run).toMatchObject({ attemptNumber: 2, status: "active" });
      expect(after.attempts).toMatchObject([
        {
          number: 1,
          kind: "start",
          fromVisitId: null,
          startedByUserId: harness.requireSetup().userId,
          startedAt: new Date(STARTED_AT),
          status: "failed",
          endNodeId: before.run.endNodeId,
          errorJson: before.run.errorJson,
          outputJson: null,
          completedAt: new Date(SETTLED_AT),
          lanesJson: {
            laneGroups: { [group.id]: { status: "failed", laneCount: 2 } },
            lanes: Object.fromEntries(
              settled.lanes.map((lane) => [lane.id, { status: lane.status }]),
            ),
          },
        },
        {
          number: 2,
          kind: "rerun",
          fromVisitId: pick.id,
          startedByUserId: member.userId,
          startedAt: new Date(SECOND_AT),
          status: null,
          completedAt: null,
          lanesJson: null,
        },
      ]);
      expect(h.visitAttempts(after)).toEqual([
        { nodeId: "pick", ...supersededInTwo("succeeded") },
        { nodeId: "left", ...supersededInTwo("failed") },
        { nodeId: "right", ...supersededInTwo("cancelled") },
        { nodeId: "pick", status: "active", attemptNumber: 2, ...kept },
      ]);
    },
    30_000,
  );

  serialTest(
    "steering a succeeded run saves attempt 2 and attempt 1's output and end node",
    async () => {
      harness.setTime(STARTED_AT);
      const { executionId, workItemId } =
        await harness.startRun(outputDocument());
      harness.setTime(SETTLED_AT);
      await completeNext(workItemId, { summary: "First answer" });
      const answer = harness.visitOf(
        await harness.getRun(executionId),
        "answer",
      );
      const member = await h.addMember("write");

      harness.setTime(SECOND_AT);
      const sent = await h.steer(
        executionId,
        answer.id,
        "Shorter, please.",
        member.headers,
      );

      expect(sent.error).toBeNull();
      const after = await h.storedRun(executionId);
      expect(after.run).toMatchObject({
        attemptNumber: 2,
        status: "active",
        endNodeId: null,
        outputJson: null,
        completedAt: null,
      });
      expect(after.attempts).toMatchObject([
        {
          number: 1,
          kind: "start",
          startedAt: new Date(STARTED_AT),
          status: "succeeded",
          endNodeId: "done",
          errorJson: null,
          outputJson: { reply: "First answer" },
          completedAt: new Date(SETTLED_AT),
          lanesJson: { laneGroups: {}, lanes: {} },
        },
        {
          number: 2,
          kind: "steer",
          fromVisitId: answer.id,
          startedByUserId: member.userId,
          startedAt: new Date(SECOND_AT),
          status: null,
        },
      ]);
      expect(h.visitAttempts(after)).toEqual([
        { nodeId: "answer", ...supersededInTwo("succeeded") },
        { nodeId: "done", ...supersededInTwo("succeeded") },
        { nodeId: "answer", status: "active", attemptNumber: 2, ...kept },
      ]);
    },
    30_000,
  );

  serialTest(
    "overruling a succeeded run saves attempt 2 and the lanes as attempt 1 left them",
    async () => {
      const { executionId, group, lane, pick } = await startLeftOnlyRun();
      const member = await h.addMember("write");

      harness.setTime(SECOND_AT);
      const sent = await h.overrule(
        executionId,
        pick.id,
        takeBoth,
        member.headers,
      );

      expect(sent.error).toBeNull();
      const reopened = await harness.getRun(executionId);
      expect(reopened.laneGroups).toMatchObject([
        { id: group.id, status: "open", laneCount: 2 },
      ]);
      const after = await h.storedRun(executionId);
      expect(after.run).toMatchObject({ attemptNumber: 2, status: "active" });
      expect(after.attempts).toMatchObject([
        {
          number: 1,
          kind: "start",
          status: "succeeded",
          completedAt: new Date(SETTLED_AT),
        },
        {
          number: 2,
          kind: "overrule",
          fromVisitId: pick.id,
          startedByUserId: member.userId,
          startedAt: new Date(SECOND_AT),
          status: null,
        },
      ]);
      expect(after.attempts[0]?.lanesJson).toEqual({
        laneGroups: { [group.id]: { status: "merged", laneCount: 1 } },
        lanes: {
          [lane.id]: {
            status: lane.status,
            arrivedAtNodeId: lane.arrivedAtNodeId,
            arrivalArgs: lane.arrivalArgs,
            arrivedFromVisitId: lane.arrivedFromVisitId,
            arrivalTransition: lane.arrivalTransition,
            mergedIntoVisitId: lane.mergedIntoVisitId,
          },
        },
      });
      expect(h.visitAttempts(after)).toEqual([
        { nodeId: "pick", status: "succeeded", attemptNumber: 1, ...kept },
        { nodeId: "left", status: "succeeded", attemptNumber: 1, ...kept },
        { nodeId: "right", status: "active", attemptNumber: 2, ...kept },
      ]);
    },
    30_000,
  );

  serialTest(
    "a third attempt saves how attempt 2 ended and carries the other visits forward",
    async () => {
      const { executionId, workItemId, group, pick, settled } =
        await startLeftOnlyRun();
      harness.setTime(SECOND_AT);
      expect(
        (await h.overrule(executionId, pick.id, takeBoth)).error,
      ).toBeNull();
      harness.setTime(SECOND_SETTLED_AT);
      await completeNext(workItemId);
      const second = await harness.getRun(executionId);
      expect(second.runStatus).toBe("succeeded");
      const right = harness.visitOf(second, "right");
      const attemptOne = (await h.storedRun(executionId)).attempts[0];

      harness.setTime(THIRD_AT);
      expect((await h.rerun(executionId, right.id)).error).toBeNull();

      const after = await h.storedRun(executionId);
      expect(after.run).toMatchObject({ attemptNumber: 3, status: "active" });
      expect(after.attempts).toHaveLength(3);
      expect(after.attempts[0]).toEqual(
        attemptOne as NonNullable<typeof attemptOne>,
      );
      expect(after.attempts.slice(1)).toMatchObject([
        {
          number: 2,
          kind: "overrule",
          fromVisitId: pick.id,
          startedAt: new Date(SECOND_AT),
          status: "succeeded",
          completedAt: new Date(SECOND_SETTLED_AT),
          lanesJson: {
            laneGroups: { [group.id]: { status: "merged", laneCount: 2 } },
            lanes: Object.fromEntries(
              second.lanes.map((lane) => [lane.id, { status: lane.status }]),
            ),
          },
        },
        {
          number: 3,
          kind: "rerun",
          fromVisitId: right.id,
          startedAt: new Date(THIRD_AT),
          status: null,
        },
      ]);
      expect(second.lanes).toHaveLength(2);
      expect(h.visitAttempts(after)).toEqual([
        { nodeId: "pick", status: "succeeded", attemptNumber: 1, ...kept },
        { nodeId: "left", status: "succeeded", attemptNumber: 1, ...kept },
        {
          nodeId: "right",
          status: "superseded",
          attemptNumber: 2,
          supersededInAttempt: 3,
          statusBeforeSuperseded: "succeeded",
        },
        { nodeId: "right", status: "active", attemptNumber: 3, ...kept },
      ]);
      const now = await harness.getRun(executionId);
      for (const nodeId of ["pick", "left"]) {
        expect(harness.visitOf(now, nodeId).id).toBe(
          harness.visitOf(settled, nodeId).id,
        );
      }
    },
    30_000,
  );
});

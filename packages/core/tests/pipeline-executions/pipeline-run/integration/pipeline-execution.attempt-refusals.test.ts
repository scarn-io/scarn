/**
 * A run must settle before a person can start its next attempt: re-running,
 * steering, overruling and previewing an overrule are refused while it is
 * active or waiting, and a refusal writes nothing.
 */
import { beforeAll, describe, expect } from "bun:test";
import { asc, eq } from "drizzle-orm";
import type { PipelineDocument } from "@scarn/shared-core/pipelines";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import {
  conversationMessages,
  conversations,
  taskRuns,
  tasks,
} from "@/lib/db/schema";
import { serialTest } from "tests/utils";
import { createAttemptHarness } from "./attempt-test-support";

describe("pipeline execution attempt refusals", () => {
  const h = createAttemptHarness("pipeline-run-attempt-refusals");
  const { harness } = h;

  beforeAll(async () => {
    await harness.setUp();
  });

  /** `check` goes on to the step `fix`, or to the decision wait `review` when its result says so. */
  const document = (): PipelineDocument => {
    const { stepKey } = harness.requireSetup();
    return {
      schemaVersion: 1,
      key: harness.uniqueKey("attempt-refusals"),
      start: { to: "check" },
      nodes: {
        check: {
          kind: "step",
          step: stepKey,
          next: {
            overridable: true,
            routes: [
              {
                when: { path: "result.review", op: "equal", value: true },
                to: "review",
              },
            ],
            otherwise: { to: "fix" },
          },
        },
        review: {
          kind: "wait",
          for: "decision",
          actions: [{ key: "approve", label: "Approve", body: "optional" }],
          next: { routes: [{ to: "done" }] },
        },
        fix: {
          kind: "step",
          step: stepKey,
          next: { routes: [{ to: "done" }] },
        },
        done: { kind: "succeed" },
      },
    };
  };

  const startUnsettledRun = async (runStatus: "active" | "waiting") => {
    const { executionId, workItemId } = await harness.startRun(document());
    await h.completeNext(workItemId, { review: runStatus === "waiting" });
    const run = await harness.getRun(executionId);
    expect(run.runStatus).toBe(runStatus);
    const check = harness.visitOf(run, "check");
    expect(check).toMatchObject({ status: "succeeded", conversationId: null });
    return { executionId, workItemId, run, check };
  };

  /** Everything a steer could write: the run's rows, its Tasks' runs and the project's conversations. */
  const storedState = async (executionId: UuidV7) => {
    const db = getDb();
    const { projectId } = harness.requireSetup();
    const [run, runsOfTasks, opened, messages] = await Promise.all([
      h.storedRun(executionId),
      db
        .select({ taskRun: taskRuns })
        .from(taskRuns)
        .innerJoin(tasks, eq(tasks.id, taskRuns.taskId))
        .where(eq(tasks.pipelineRunId, executionId))
        .orderBy(asc(taskRuns.id)),
      db
        .select()
        .from(conversations)
        .where(eq(conversations.projectId, projectId)),
      db
        .select({ id: conversationMessages.id })
        .from(conversationMessages)
        .innerJoin(
          conversations,
          eq(conversations.id, conversationMessages.conversationId),
        )
        .where(eq(conversations.projectId, projectId)),
    ]);
    return { ...run, runsOfTasks, opened, messages };
  };

  for (const runStatus of ["active", "waiting"] as const) {
    serialTest(
      `re-running, steering, overruling and previewing are refused while the run is ${runStatus}`,
      async () => {
        const { executionId, check } = await startUnsettledRun(runStatus);
        const before = await h.storedRun(executionId);
        expect(before.attempts).toEqual([]);
        const overrule = {
          routes: [
            runStatus === "active"
              ? { kind: "route" as const, index: 0 }
              : { kind: "otherwise" as const },
          ],
          reason: "Take the other route",
        };

        const refusals = {
          rerun: await h.rerun(executionId, check.id),
          steer: await h.steer(executionId, check.id, "Look again."),
          overrule: await h.overrule(executionId, check.id, overrule),
          preview: await h.overrule(executionId, check.id, {
            ...overrule,
            preview: true,
          }),
        };

        for (const [action, refused] of Object.entries(refusals)) {
          expect({
            action,
            status: refused.error?.status,
            value: refused.error?.value,
          }).toMatchObject({
            action,
            status: 422,
            value: { code: "PIPELINE_RUN_NOT_SETTLED" },
          });
        }
        expect(await h.storedRun(executionId)).toEqual(before);
      },
      30_000,
    );

    serialTest(
      `a steer refused while the run is ${runStatus} writes nothing for a step that never handed over`,
      async () => {
        const { executionId, check } = await startUnsettledRun(runStatus);
        const before = await storedState(executionId);
        expect(before.opened).toEqual([]);

        const refused = await h.steer(executionId, check.id, "Look again.");

        expect(refused.error?.value).toMatchObject({
          code: "PIPELINE_RUN_NOT_SETTLED",
        });
        expect(await storedState(executionId)).toEqual(before);
      },
      30_000,
    );
  }

  serialTest(
    "a steer refused on a step that is running leaves its Task running",
    async () => {
      const { executionId, workItemId, run } =
        await startUnsettledRun("active");
      const running = await harness.claimOne(workItemId);
      const before = await storedState(executionId);

      const refused = await h.steer(
        executionId,
        harness.visitOf(run, "fix").id,
        "Look again.",
      );

      expect(refused.error?.value).toMatchObject({
        code: "PIPELINE_RUN_NOT_SETTLED",
      });
      expect(await storedState(executionId)).toEqual(before);
      expect((await harness.getTaskRun(running.taskId)).status).toBe("running");
      await harness.complete(running, "succeeded");
      expect((await harness.getRun(executionId)).runStatus).toBe("succeeded");
    },
    30_000,
  );
});

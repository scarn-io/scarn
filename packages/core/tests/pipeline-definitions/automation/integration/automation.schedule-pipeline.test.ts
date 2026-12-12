import { describe, expect } from "bun:test";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { createAppContext } from "@/lib/di";
import {
  fireSchedule,
  type FireScheduleInput,
  type FireScheduleResult,
} from "@/pipeline-definitions/automation/application/fire-schedule";
import { grant } from "tests/tasks/task/grants-test-support";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import {
  createRunnerHarness,
  projectAutomation,
  uniqueKey,
  type RunnerHarness,
} from "./automation-runner-test-support";

const NOW = new Date("2026-11-02T09:00:00.000Z");
const appContext = createAppContext({ timeProvider: fixedTimeProvider(NOW) });

const at = (minutes: number) =>
  new Date(Date.UTC(2026, 10, 2, 8, minutes, 0, 0));

type Target = Omit<FireScheduleInput, "scheduledFor">;

/**
 * A project with a single-step pipeline and a project automation whose
 * `poll` schedule rule starts it with `concurrency`.
 */
const setUp = async (
  label: string,
  concurrency: { max: number; waiting: number },
) => {
  const h = await createRunnerHarness(label);
  const step = await h.createStep("poll");
  const pipeline = await h.createPipeline(step);
  const key = uniqueKey("poller");
  await h.publish(
    projectAutomation(key, [
      {
        key: "poll",
        event: "schedule",
        cron: "*/15 * * * *",
        concurrency,
        next: { routes: [{ kind: "pipeline", to: pipeline.key }] },
      },
    ]),
  );
  const automation = await appContext.automationRepo.findByKey(
    h.projectId,
    key,
  );
  if (!automation) {
    throw new Error(`No automation ${key}`);
  }
  const [schedule] =
    await appContext.automationScheduleRepo.listLiveByAutomationId(
      automation.id,
    );
  if (!schedule) {
    throw new Error("Expected the publish to create the schedule");
  }
  const target: Target = {
    schedule,
    automation: {
      automation,
      latestVersion: await appContext.automationRepo.loadLatestActiveVersion(
        automation.id,
      ),
    },
  };
  return { h, target };
};

const fire = async (target: Target, scheduledFor: Date) =>
  await getDb().transaction(
    async (tx) =>
      await fireSchedule({ ...target, scheduledFor }, appContext, tx),
  );

const runIdOf = (result: FireScheduleResult): UuidV7 => {
  if (result.outcome !== "fired" || result.pipelineRunId === null) {
    throw new Error(`Expected a pipeline run, got ${JSON.stringify(result)}`);
  }
  return result.pipelineRunId;
};

const runOf = async (h: RunnerHarness, pipelineExecutionId: UuidV7) =>
  await unwrapAsync(
    h.apiClient.api["pipeline-executions"]({ pipelineExecutionId }).get({
      headers: h.headers,
    }),
  );

const cancel = async (h: RunnerHarness, pipelineExecutionId: UuidV7) =>
  await unwrapAsync(
    h.apiClient.api["pipeline-executions"]({
      pipelineExecutionId,
    }).cancel.put(undefined, { headers: h.headers }),
  );

/** Claims and succeeds the run's only queued step Task, ending the run. */
const succeedRun = async (h: RunnerHarness) => {
  const claims = await unwrapAsync(
    h.apiClient.api["task-runs"].claims.post(
      {
        projectId: h.projectId,
        workerId: `schedule-pipeline-${crypto.randomUUID()}`,
        batchSize: 1,
        leaseDurationSeconds: 30,
      },
      { headers: h.headers },
    ),
  );
  const [claimed] = claims;
  if (!claimed) {
    throw new Error("Expected a claim");
  }
  await unwrapAsync(
    h.apiClient.api["task-runs"]({
      taskRunId: claimed.task.id,
    }).completions.post(
      {
        claimToken: claimed.claimToken,
        status: "succeeded",
        resultJson: {},
        errorJson: null,
      },
      { headers: h.headers },
    ),
  );
};

const expectHeld = async (h: RunnerHarness, runId: UuidV7) => {
  expect(await runOf(h, runId)).toMatchObject({
    runStatus: "active",
    status: "queued",
    startedAt: null,
    visits: [],
  });
};

const expectStarted = async (h: RunnerHarness, runId: UuidV7) => {
  const run = await runOf(h, runId);
  expect(run.startedAt).not.toBeNull();
  expect(run.visits).toHaveLength(1);
};

/**
 * A schedule rule that targets a pipeline limits whole runs with its
 * `max`/`waiting` (decision 13): a run starts, is held before it starts, or
 * the tick is skipped; a run that ends starts the oldest held one.
 */
describe("schedule → pipeline run admission", () => {
  concurrentTest(
    "starts a run with no work item, owned by the schedule",
    async () => {
      const { h, target } = await setUp("sched-pipeline-start", {
        max: 1,
        waiting: 0,
      });
      const runId = runIdOf(await fire(target, at(0)));
      expect(await runOf(h, runId)).toMatchObject({
        workItemId: null,
        status: "queued",
      });
      await expectStarted(h, runId);
      const stored = await appContext.pipelineRunRepo.load(runId);
      expect(stored).toMatchObject({
        startedByScheduleId: target.schedule.id,
        scheduledFor: at(0),
        startedByAutomationId: target.automation.automation.id,
      });
    },
  );

  concurrentTest(
    "{ max: 1, waiting: 0 }: a second tick while #1 is open is skipped",
    async () => {
      const { target } = await setUp("sched-pipeline-skip", {
        max: 1,
        waiting: 0,
      });
      const first = runIdOf(await fire(target, at(0)));
      expect(await fire(target, at(15))).toEqual({
        outcome: "skipped",
        group: { kind: "schedule", name: target.schedule.id, scope: "" },
        heldBy: [first],
      });
      expect(
        await appContext.automationScheduleRepo.load(target.schedule.id),
      ).toMatchObject({ lastSkippedAt: NOW, skippedCountSinceFire: 1 });
    },
  );

  concurrentTest(
    "{ max: 1, waiting: 1 }: the second tick is held, the third skipped; #2 starts when #1 succeeds",
    async () => {
      const { h, target } = await setUp("sched-pipeline-hold", {
        max: 1,
        waiting: 1,
      });
      const first = runIdOf(await fire(target, at(0)));
      const second = runIdOf(await fire(target, at(15)));
      await expectHeld(h, second);
      expect(await fire(target, at(30))).toMatchObject({
        outcome: "skipped",
        heldBy: [first, second],
      });

      await succeedRun(h);

      expect((await runOf(h, first)).status).toBe("succeeded");
      await expectStarted(h, second);
    },
  );

  concurrentTest(
    "{ max: 1, waiting: 1 }: #2 starts when #1 is cancelled",
    async () => {
      const { h, target } = await setUp("sched-pipeline-cancel", {
        max: 1,
        waiting: 1,
      });
      const first = runIdOf(await fire(target, at(0)));
      const second = runIdOf(await fire(target, at(15)));
      await expectHeld(h, second);

      await cancel(h, first);

      await expectStarted(h, second);
    },
  );

  concurrentTest(
    "cancelling a held run ends it without starting anything else",
    async () => {
      const { h, target } = await setUp("sched-pipeline-cancel-held", {
        max: 1,
        waiting: 2,
      });
      const first = runIdOf(await fire(target, at(0)));
      const second = runIdOf(await fire(target, at(15)));
      const third = runIdOf(await fire(target, at(30)));

      expect((await cancel(h, second)).status).toBe("cancelled");

      await expectStarted(h, first);
      await expectHeld(h, third);
    },
  );

  concurrentTest(
    "{ max: 2, waiting: 0 }: two run at once, the third tick is skipped",
    async () => {
      const { h, target } = await setUp("sched-pipeline-two", {
        max: 2,
        waiting: 0,
      });
      const first = runIdOf(await fire(target, at(0)));
      const second = runIdOf(await fire(target, at(15)));
      await expectStarted(h, first);
      await expectStarted(h, second);
      expect(await fire(target, at(30))).toMatchObject({
        outcome: "skipped",
        heldBy: [first, second],
      });
    },
  );

  concurrentTest("two concurrent ticks never exceed max", async () => {
    const { target } = await setUp("sched-pipeline-race", {
      max: 1,
      waiting: 0,
    });
    const results = await Promise.all(
      [0, 15, 30, 45].map(async (minutes) => await fire(target, at(minutes))),
    );
    expect(results.filter((result) => result.outcome === "fired")).toHaveLength(
      1,
    );
    expect(
      await appContext.pipelineRunRepo.listOpenByScheduleId(
        target.schedule.id,
        getDb(),
      ),
    ).toHaveLength(1);
  });

  concurrentTest(
    "publishing a schedule onto a pipeline whose step has self grants succeeds with a warning",
    async () => {
      const h = await createRunnerHarness("sched-pipeline-warn");
      const step = await h.createStep("fix", {
        grants: [grant("read", "project"), grant("update", "self")],
      });
      const pipeline = await h.createPipeline(step);
      const published = await h.publish(
        projectAutomation(uniqueKey("nightly"), [
          {
            key: "nightly",
            event: "schedule",
            cron: "0 2 * * *",
            next: { routes: [{ kind: "pipeline", to: pipeline.key }] },
          },
        ]),
      );
      expect(published.published).toBe(true);
      expect(published.warnings).toEqual([
        `pipeline "${pipeline.key}" step "${step.key}" has self grants, which a scheduled run (no work item) won't get`,
      ]);
      expect(parseUuidV7(published.automation.id)).toBeDefined();
    },
  );
});

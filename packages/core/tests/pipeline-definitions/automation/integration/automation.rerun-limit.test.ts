/**
 * Starting a settled run's next attempt opens the run again, so it needs a
 * free place under the limit of the schedule or event rule that owns it.
 */
import { describe, expect, test } from "bun:test";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { createAppContext } from "@/lib/di";
import { fireSchedule } from "@/pipeline-definitions/automation/application/fire-schedule";
import { fixedTimeProvider, unwrapAsync } from "tests/utils";
import {
  startEventRulePipeline,
  startEventRuleTask,
} from "../event-rule-ownership-test-support";
import {
  createRunnerHarness,
  projectAutomation,
  uniqueKey,
  type RunnerHarness,
} from "./automation-runner-test-support";

const context = createAppContext({
  timeProvider: fixedTimeProvider(new Date("2026-11-02T09:00:00.000Z")),
});

type Limit = { max: number; waiting: number };

const publishRule = async (
  label: string,
  concurrency: Limit,
  trigger: { event: string; cron?: string },
) => {
  const h = await createRunnerHarness(label);
  const step = await h.createStep("poll");
  const pipeline = await h.createPipeline(step);
  const key = uniqueKey("limited");
  await h.publish(
    projectAutomation(key, [
      {
        key: "rule",
        ...trigger,
        concurrency,
        next: { routes: [{ kind: "pipeline", to: pipeline.key }] },
      },
    ]),
  );
  const automation = await context.automationRepo.findByKey(h.projectId, key);
  if (!automation) throw new Error("Expected the automation");
  return { h, step, pipeline, automation };
};

const setUpSchedule = async (label: string, concurrency: Limit) => {
  const { h, automation } = await publishRule(label, concurrency, {
    event: "schedule",
    cron: "*/15 * * * *",
  });
  const [schedule] =
    await context.automationScheduleRepo.listLiveByAutomationId(automation.id);
  if (!schedule) throw new Error("Expected the schedule");
  const latestVersion = await context.automationRepo.loadLatestActiveVersion(
    automation.id,
  );
  let minutes = 0;
  const start = async (): Promise<UuidV7> => {
    const scheduledFor = new Date(Date.UTC(2026, 10, 2, 8, (minutes += 1)));
    const fired = await getDb().transaction(
      async (tx) =>
        await fireSchedule(
          { schedule, automation: { automation, latestVersion }, scheduledFor },
          context,
          tx,
        ),
    );
    if (fired.outcome !== "fired" || fired.pipelineRunId === null) {
      throw new Error(`Expected a run, got ${JSON.stringify(fired)}`);
    }
    return fired.pipelineRunId;
  };
  return { h, start };
};

const setUpEventRule = async (label: string, concurrency: Limit) => {
  const { h, step, pipeline, automation } = await publishRule(
    label,
    concurrency,
    { event: "integrations.github.pull_request" },
  );
  const [rule] = await context.automationEventRuleRepo.listLiveByAutomationId(
    automation.id,
  );
  if (!rule) throw new Error("Expected the event rule");
  const owner = {
    projectId: h.projectId,
    automationId: automation.id,
    eventRuleId: rule.id,
    concurrency: rule.concurrency,
    concurrencyGroupKeys: rule.concurrencyGroupKeys,
  };
  const start = async (): Promise<UuidV7> => {
    const result = await startEventRulePipeline(owner, pipeline.key);
    if (result.outcome !== "started") {
      throw new Error(`Expected a started run, got ${result.outcome}`);
    }
    return result.run.id;
  };
  return { h, start, startTask: () => startEventRuleTask(owner, step.id) };
};

const runRoutes = (h: RunnerHarness, pipelineExecutionId: UuidV7) =>
  h.apiClient.api["pipeline-executions"]({ pipelineExecutionId });

const runOf = async (h: RunnerHarness, runId: UuidV7) =>
  await unwrapAsync(runRoutes(h, runId).get({ headers: h.headers }));

const succeedRun = async (h: RunnerHarness, runId: UuidV7) => {
  const [claimed] = await unwrapAsync(
    h.apiClient.api["task-runs"].claims.post(
      {
        projectId: h.projectId,
        workerId: `rerun-limit-${crypto.randomUUID()}`,
        batchSize: 1,
        leaseDurationSeconds: 30,
      },
      { headers: h.headers },
    ),
  );
  if (!claimed) throw new Error("Expected a claim");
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
  const run = await runOf(h, runId);
  expect(run.runStatus).toBe("succeeded");
  const [visit] = run.visits;
  if (!visit) throw new Error("Expected a visit");
  return visit;
};

const attemptActions = (h: RunnerHarness, runId: UuidV7, visitId: UuidV7) => {
  const visit = runRoutes(h, runId).visits({ visitId });
  const overrule = {
    routes: [{ kind: "route" as const, index: 0 }],
    reason: "Try the other route",
    acceptMissing: false,
  };
  return {
    rerun: () => visit.rerun.post(undefined, { headers: h.headers }),
    steer: () =>
      visit.messages.post({ body: "Look again." }, { headers: h.headers }),
    preview: () =>
      visit.route.post({ ...overrule, preview: true }, { headers: h.headers }),
  };
};

describe("the next attempt of a run its schedule or event rule limits", () => {
  for (const [owner, setUp] of [
    ["schedule", setUpSchedule],
    ["event rule", setUpEventRule],
  ] as const) {
    const label = owner.replace(" ", "-");

    test(`is refused while the ${owner} has no free place, and starts once it does`, async () => {
      const { h, start } = await setUp(`rerun-${label}-full`, {
        max: 1,
        waiting: 1,
      });
      const first = await start();
      const visit = await succeedRun(h, first);
      const second = await start();
      const before = await runOf(h, first);
      const actions = attemptActions(h, first, visit.id);

      for (const act of [actions.rerun, actions.steer, actions.preview]) {
        const refused = await act();
        expect(refused.error?.status as number).toBe(422);
        expect(refused.error?.value).toMatchObject({
          code: "PIPELINE_RUN_LIMIT_REACHED",
          meta: { max: 1, heldBy: [second] },
        });
      }
      expect(await runOf(h, first)).toEqual(before);

      await unwrapAsync(
        runRoutes(h, second).cancel.put(undefined, { headers: h.headers }),
      );
      const rerun = await unwrapAsync(actions.rerun());
      expect(rerun).toMatchObject({ runStatus: "active", attemptNumber: 2 });
    });

    test(`of two of the ${owner}'s runs at once, only one starts`, async () => {
      const { h, start } = await setUp(`rerun-${label}-race`, {
        max: 1,
        waiting: 0,
      });
      const first = await start();
      const firstVisit = await succeedRun(h, first);
      const second = await start();
      const secondVisit = await succeedRun(h, second);

      const results = await Promise.all([
        attemptActions(h, first, firstVisit.id).rerun(),
        attemptActions(h, second, secondVisit.id).rerun(),
      ]);

      expect(
        results.map((result) => result.error?.status ?? 200).sort(),
      ).toEqual([200, 422]);
    });

    test(`is refused as not settled while the run itself holds the ${owner}'s place`, async () => {
      const { h, start } = await setUp(`rerun-${label}-open`, {
        max: 1,
        waiting: 0,
      });
      const runId = await start();
      const [visit] = (await runOf(h, runId)).visits;
      if (!visit) throw new Error("Expected a visit");
      const refused = await attemptActions(h, runId, visit.id).rerun();
      expect(refused.error?.value).toMatchObject({
        code: "PIPELINE_RUN_NOT_SETTLED",
      });
    });
  }

  test("is refused while a Task of the event rule holds its place", async () => {
    const { h, start, startTask } = await setUpEventRule("rerun-event-task", {
      max: 1,
      waiting: 0,
    });
    const runId = await start();
    const visit = await succeedRun(h, runId);
    expect((await startTask()).ok).toBe(true);

    const refused = await attemptActions(h, runId, visit.id).rerun();
    expect(refused.error?.value).toMatchObject({
      code: "PIPELINE_RUN_LIMIT_REACHED",
      meta: { max: 1, heldBy: [] },
    });
  });
});

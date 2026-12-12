import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { pipelineRuns, tasks } from "@/lib/db/schema";
import { createAppContext } from "@/lib/di";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import { drainOutbox } from "tests/support/drain-outbox";
import {
  createRunnerHarness,
  projectAutomation,
  uniqueKey,
  type RunnerHarness,
} from "./automation-runner-test-support";
import {
  startEventRulePipeline,
  startEventRuleTask,
} from "../event-rule-ownership-test-support";

const setup = async (
  label: string,
  concurrency = { max: 1, waiting: 1 },
  namedGroup?: string,
) => {
  const h = await createRunnerHarness(label);
  const step = await h.createStep("event");
  const pipeline = await h.createPipeline(step);
  if (namedGroup) {
    await unwrapAsync(
      h.apiClient.api
        .projects({ projectId: h.projectId })
        ["concurrency-groups"]({ key: namedGroup })
        .put({ per: "project", max: 1, waiting: 1 }, { headers: h.headers }),
    );
  }
  const key = uniqueKey("events");
  const rules = (keys: string[]) =>
    keys.map((ruleKey) => ({
      key: ruleKey,
      event: "integrations.github.pull_request",
      concurrency,
      ...(namedGroup ? { concurrencyGroups: [namedGroup] } : {}),
      next: { routes: [{ kind: "pipeline", to: pipeline.key }] },
    }));
  await h.publish(projectAutomation(key, rules(["first", "second"])));
  const context = createAppContext();
  const automation = await context.automationRepo.findByKey(h.projectId, key);
  if (!automation) throw new Error("Expected automation");
  const rows = await context.automationEventRuleRepo.listLiveByAutomationId(
    automation.id,
  );
  const starts = rows.map((rule) => ({
    projectId: h.projectId,
    automationId: automation.id,
    eventRuleId: rule.id,
    concurrency: rule.concurrency,
    concurrencyGroupKeys: rule.concurrencyGroupKeys,
  }));
  const first = starts[0];
  const second = starts[1];
  if (!first || !second) throw new Error("Expected event rules");
  return { h, step, pipeline, key, rules, first, second, context };
};

const completeOne = async (h: RunnerHarness) => {
  const [claim] = await unwrapAsync(
    h.apiClient.api["task-runs"].claims.post(
      {
        projectId: h.projectId,
        workerId: crypto.randomUUID(),
        batchSize: 1,
        leaseDurationSeconds: 30,
      },
      { headers: h.headers },
    ),
  );
  if (!claim) throw new Error("Expected queued Task");
  await unwrapAsync(
    h.apiClient.api["task-runs"]({ taskRunId: claim.task.id }).completions.post(
      {
        claimToken: claim.claimToken,
        status: "succeeded",
        resultJson: {},
        errorJson: null,
      },
      { headers: h.headers },
    ),
  );
  await drainOutbox(
    createAppContext({
      timeProvider: fixedTimeProvider(new Date("2026-11-02T09:00:00.000Z")),
    }),
    { projectId: h.projectId },
  );
};

describe("event rule ownership", () => {
  concurrentTest(
    "Task intrinsic groups serialize parallel arrivals and promote waiting work",
    async () => {
      const s = await setup("event-task-limit");
      const results = await Promise.all(
        Array.from({ length: 4 }, () => startEventRuleTask(s.first, s.step.id)),
      );
      const created = results.flatMap((result) =>
        result.ok ? [result.value.task] : [],
      );
      expect(created.map((task) => task.status).sort()).toEqual([
        "queued",
        "waiting_for_concurrency_slot",
      ]);
      expect(results.filter((result) => !result.ok)).toHaveLength(2);
      const waiting = created.find(
        (task) => task.status === "waiting_for_concurrency_slot",
      );
      if (!waiting) throw new Error("Expected waiting Task");
      await completeOne(s.h);
      expect((await s.context.taskRepo.load(waiting.id))?.status).toBe(
        "queued",
      );
    },
  );

  concurrentTest(
    "parallel starts obey max/waiting, persist the owner, and completion promotes a held run",
    async () => {
      const s = await setup("event-run-owner");
      const results = await Promise.all(
        Array.from({ length: 4 }, () =>
          startEventRulePipeline(s.first, s.pipeline.key),
        ),
      );
      expect(results.map((result) => result.outcome).sort()).toEqual([
        "held",
        "skipped",
        "skipped",
        "started",
      ]);
      const started = results.find((result) => result.outcome === "started");
      const held = results.find((result) => result.outcome === "held");
      if (started?.outcome !== "started" || held?.outcome !== "held") {
        throw new Error("Expected started and held runs");
      }
      for (const result of [started, held]) {
        const [row] = await getDb()
          .select()
          .from(pipelineRuns)
          .where(eq(pipelineRuns.id, result.run.id));
        expect(row).toMatchObject({
          startedByEventRuleId: s.first.eventRuleId,
          startedByAutomationId: s.first.automationId,
          startedBySlackThreadId: null,
          triggeredByUserId: null,
          workItemId: null,
        });
        expect(
          await s.context.pipelineRunRepo.load(result.run.id),
        ).toMatchObject({
          startedByEventRuleId: s.first.eventRuleId,
        });
      }
      expect(held.run.startedAt).toBeNull();
      await completeOne(s.h);
      const promoted = await unwrapAsync(
        s.h.apiClient.api["pipeline-executions"]({
          pipelineExecutionId: held.run.id,
        }).get({ headers: s.h.headers }),
      );
      expect(promoted.startedAt).not.toBeNull();
      expect(promoted.visits).toHaveLength(1);
      expect(
        (await s.context.pipelineRunRepo.load(started.run.id))?.status,
      ).toBe("succeeded");
      expect(
        (await startEventRulePipeline(s.second, s.pipeline.key)).outcome,
      ).toBe("started");
    },
  );

  concurrentTest(
    "Task owners persist and different rules share a named limit and promotion",
    async () => {
      const groupKey = uniqueKey("shared");
      const s = await setup(
        "event-task-owner",
        { max: 3, waiting: 3 },
        groupKey,
      );
      const first = await startEventRuleTask(s.first, s.step.id);
      const second = await startEventRuleTask(s.second, s.step.id);
      const dropped = await startEventRuleTask(s.first, s.step.id);
      if (!first.ok || !second.ok) throw new Error("Expected Tasks");
      expect(first.value.task.status).toBe("queued");
      expect(second.value.task.status).toBe("waiting_for_concurrency_slot");
      expect(dropped.ok).toBe(false);
      const [row] = await getDb()
        .select()
        .from(tasks)
        .where(eq(tasks.id, first.value.task.id));
      expect(row).toMatchObject({
        startedByEventRuleId: s.first.eventRuleId,
        workItemId: null,
        conversationId: null,
        startedByUserId: null,
      });
      expect(await s.context.taskRepo.load(first.value.task.id)).toMatchObject({
        startedByEventRuleId: s.first.eventRuleId,
      });
      const memberships = await unwrapAsync(
        s.h.apiClient.api
          .projects({ projectId: s.h.projectId })
          .tasks({ taskId: first.value.task.id })
          ["concurrency-groups"].get({ headers: s.h.headers }),
      );
      expect(memberships.map((group) => group.kind)).toContain("event_rule");
      await completeOne(s.h);
      expect(
        (await s.context.taskRepo.load(second.value.task.id))?.status,
      ).toBe("queued");
    },
  );

  concurrentTest(
    "run admission and promotion use current rule limits, including after removal",
    async () => {
      const s = await setup("event-current-limit");
      const first = await startEventRulePipeline(s.first, s.pipeline.key);
      const held = await startEventRulePipeline(s.first, s.pipeline.key);
      if (first.outcome !== "started" || held.outcome !== "held") {
        throw new Error("Expected started and held runs");
      }
      await s.h.publish(
        projectAutomation(s.key, [
          {
            ...s.rules(["first"])[0],
            concurrency: { max: 2, waiting: 1 },
          },
        ]),
      );
      expect(
        (await startEventRulePipeline(s.first, s.pipeline.key)).outcome,
      ).toBe("started");
      await s.h.publish(
        projectAutomation(s.key, [
          {
            key: "unrelated",
            event: "workItem.created",
            next: { routes: [{ kind: "skip" }] },
          },
        ]),
      );
      await completeOne(s.h);
      expect(
        (await s.context.pipelineRunRepo.load(held.run.id))?.startedAt,
      ).not.toBeNull();
    },
  );

  concurrentTest(
    "publish syncs intrinsic limits and removal releases named references, retaining the old group limit",
    async () => {
      const groupKey = uniqueKey("references");
      const s = await setup(
        "event-rule-groups",
        { max: 2, waiting: 4 },
        groupKey,
      );
      const groups = s.h.apiClient.api.projects({ projectId: s.h.projectId })[
        "concurrency-groups"
      ];
      const list = () =>
        unwrapAsync(
          groups.get({ query: { kind: "all" }, headers: s.h.headers }),
        );
      const before = await list();
      expect(
        before.find(
          (group) =>
            group.kind === "event_rule" && group.name === s.first.eventRuleId,
        ),
      ).toMatchObject({
        max: 2,
        waiting: 4,
        per: "project",
        usedBy: { eventRuleIds: [s.first.eventRuleId] },
      });
      expect(
        before
          .find((group) => group.name === groupKey)
          ?.usedBy.eventRuleIds.sort(),
      ).toEqual([s.first.eventRuleId, s.second.eventRuleId].sort());
      expect(
        (
          await groups({ key: groupKey }).delete(undefined, {
            headers: s.h.headers,
          })
        ).error?.status,
      ).toBe(409);
      await s.h.publish(
        projectAutomation(s.key, [
          {
            ...s.rules(["first"])[0],
            concurrency: { max: 4, waiting: 5 },
          },
        ]),
      );
      expect(
        (await list()).find((group) => group.name === s.first.eventRuleId),
      ).toMatchObject({ max: 4, waiting: 5 });
      expect(
        (await list()).find((group) => group.name === s.second.eventRuleId),
      ).toBeUndefined();
      const removed = await s.context.concurrencyGroupRepo.findByName({
        projectId: s.h.projectId,
        kind: "event_rule",
        name: s.second.eventRuleId,
      });
      expect(removed?.limit).toEqual({ max: 2, waiting: 4 });
      await s.h.publish(
        projectAutomation(s.key, [
          {
            key: "unrelated",
            event: "workItem.created",
            next: { routes: [{ kind: "skip" }] },
          },
        ]),
      );
      await unwrapAsync(
        groups({ key: groupKey }).delete(undefined, { headers: s.h.headers }),
      );
      expect(
        (await list()).find((group) => group.name === groupKey),
      ).toBeUndefined();
    },
  );
});

import { describe, expect } from "bun:test";
import { createAppContext } from "@/lib/di";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { conversations, tasks } from "@/lib/db/schema";
import type { IntegrationEventRule } from "@scarn/sdk/contracts/automation-document";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import { drainOutbox } from "tests/support/drain-outbox";
import {
  createRunnerHarness,
  projectAutomation,
  uniqueKey,
} from "./automation-runner-test-support";
import { fireEventRuleTarget } from "../event-rule-ownership-test-support";
import {
  createPipelineFromDocument,
  singleStepPipelineDocument,
  SINGLE_STEP_NODE_ID,
} from "../../pipeline-test-support";

const event = {
  event: "integrations.github.issues" as const,
  github: {
    event: "issues" as const,
    action: "opened",
    deliveryId: "delivery-1",
    repo: { id: 42, fullName: "scarn/platform" },
  },
  payload: { issue: { title: "Fix signup" } },
};

const setup = async (
  kind: "step" | "pipeline",
  options: { max?: number; nodeKey?: string } = {},
) => {
  const h = await createRunnerHarness(`fire-rule-${kind}`);
  const step = await h.createStep("event");
  const document = singleStepPipelineDocument(uniqueKey("pipeline"), step.key);
  if (options.nodeKey !== undefined) {
    const node = document.nodes[SINGLE_STEP_NODE_ID];
    if (!node || node.kind !== "step") throw new Error("Expected work step");
    node.conversation = { key: { value: options.nodeKey } };
  }
  const pipeline = await createPipelineFromDocument(
    h.apiClient,
    h.headers,
    h.projectId,
    {
      ...document,
      inputSchema: {
        type: "object",
        properties: { title: { type: "string" }, literal: { type: "string" } },
      },
    },
  );
  const key = uniqueKey("event");
  const target = { kind, to: kind === "step" ? step.key : pipeline.key };
  await h.publish(
    projectAutomation(key, [
      {
        key: "issue",
        event: event.event,
        concurrency: { max: options.max ?? 1, waiting: 1 },
        next: { routes: [target] },
      },
    ]),
  );
  const context = createAppContext();
  const automation = await context.automationRepo.findByKey(h.projectId, key);
  if (!automation) throw new Error("Expected automation");
  const [rule] = await context.automationEventRuleRepo.listLiveByAutomationId(
    automation.id,
  );
  if (!rule) throw new Error("Expected event rule");
  const start = {
    projectId: h.projectId,
    automationId: automation.id,
    eventRuleId: rule.id,
    concurrency: rule.concurrency,
    concurrencyGroupKeys: rule.concurrencyGroupKeys,
  };
  return { h, start, target };
};

describe("shared rule firing", () => {
  const taskOfRun = async (runId: UuidV7) => {
    const [task] = await getDb()
      .select()
      .from(tasks)
      .where(eq(tasks.pipelineRunId, runId));
    return task;
  };
  const cancelRun = async (
    h: Awaited<ReturnType<typeof setup>>["h"],
    runId: UuidV7,
  ) => {
    await unwrapAsync(
      h.apiClient.api["pipeline-executions"]({
        pipelineExecutionId: runId,
      }).cancel.put(undefined, { headers: h.headers }),
    );
    await drainOutbox(
      createAppContext({
        timeProvider: fixedTimeProvider(new Date("2026-11-02T09:00:00.000Z")),
      }),
      { projectId: h.projectId },
    );
  };

  for (const [name, conversation, expected] of [
    ["literal", { key: { value: "branch:main" } }, "branch:main"],
    ["ref", { key: "event.payload.issue.title" }, "Fix signup"],
    [
      "concat",
      { key: { concat: [{ value: "issue:" }, "event.payload.issue.title"] } },
      "issue:Fix signup",
    ],
  ] satisfies [
    string,
    NonNullable<IntegrationEventRule["conversation"]>,
    string,
  ][]) {
    concurrentTest(
      `pipeline ${name} rule key survives held admission and promotion`,
      async () => {
        const { h, start, target } = await setup("pipeline");
        const owner = { ...start, conversation };
        const first = await fireEventRuleTarget(owner, target, event);
        const second = await fireEventRuleTarget(owner, target, event);
        expect(first.outcome).toBe("started");
        expect(second.outcome).toBe("held");
        if (!first.pipelineRunId || !second.pipelineRunId)
          throw new Error("Expected runs");
        const repo = createAppContext().pipelineRunRepo;
        expect(await repo.load(second.pipelineRunId)).toMatchObject({
          conversationKey: expected,
          inputJson: {},
          startedAt: null,
          startedByEventRuleId: start.eventRuleId,
        });
        expect(await taskOfRun(second.pipelineRunId)).toBeUndefined();
        const firstTask = await taskOfRun(first.pipelineRunId);
        expect(firstTask?.conversationId).not.toBeNull();
        await cancelRun(h, first.pipelineRunId);
        const secondTask = await taskOfRun(second.pipelineRunId);
        expect(secondTask).toMatchObject({
          conversationId: firstTask?.conversationId,
          startedByAutomationId: start.automationId,
        });
        const [conversationRow] = await getDb()
          .select()
          .from(conversations)
          .where(eq(conversations.id, secondTask?.conversationId ?? ""));
        expect(conversationRow?.key).toBe(expected);
      },
    );
  }

  concurrentTest(
    "pipeline rule defaults serialize visits across already admitted runs",
    async () => {
      const { h, start, target } = await setup("pipeline", { max: 2 });
      const owner = {
        ...start,
        conversation: { key: { value: "one-writer" } },
      };
      const first = await fireEventRuleTarget(owner, target, event);
      const second = await fireEventRuleTarget(owner, target, event);
      expect(second.outcome).toBe("started");
      if (!first.pipelineRunId || !second.pipelineRunId)
        throw new Error("Expected runs");
      const task = await taskOfRun(first.pipelineRunId);
      expect(await taskOfRun(second.pipelineRunId)).toBeUndefined();
      await cancelRun(h, first.pipelineRunId);
      expect(await taskOfRun(second.pipelineRunId)).toMatchObject({
        conversationId: task?.conversationId,
      });
    },
  );

  concurrentTest(
    "explicit node key takes precedence over the rule default",
    async () => {
      const { start, target } = await setup("pipeline", {
        nodeKey: "node-key",
      });
      const result = await fireEventRuleTarget(
        {
          ...start,
          conversation: { key: { value: "rule-key" } },
        },
        target,
        event,
      );
      if (!result.pipelineRunId) throw new Error("Expected run");
      const task = await taskOfRun(result.pipelineRunId);
      const [conversation] = await getDb()
        .select()
        .from(conversations)
        .where(eq(conversations.id, task?.conversationId ?? ""));
      expect(conversation?.key).toBe("node-key");
      expect(
        await createAppContext().pipelineRunRepo.load(result.pipelineRunId),
      ).toMatchObject({ conversationKey: "rule-key", inputJson: {} });
    },
  );

  concurrentTest(
    "invalid rule keys fail without starting unkeyed work",
    async () => {
      const { start, target } = await setup("pipeline");
      for (const key of [
        { value: "" },
        { value: "  " },
        "event.payload.missing",
        "event.payload.number",
        { concat: [{ value: "prefix:" }, "event.payload.missing"] },
      ]) {
        expect(
          await fireEventRuleTarget(
            {
              ...start,
              conversation: { key },
            },
            target,
            { ...event, payload: { number: 42 } },
          ),
        ).toMatchObject({
          outcome: "failed",
          reason: "AUTOMATION_CONVERSATION_KEY_INVALID",
        });
      }
      expect((await fireEventRuleTarget(start, target, event)).outcome).toBe(
        "started",
      );
    },
  );

  for (const kind of ["step", "pipeline"] as const) {
    concurrentTest(
      `${kind} starts, holds and skips overflow with dispatch metadata`,
      async () => {
        const { h, start, target } = await setup(kind);
        const args = {
          title: "event.payload.issue.title",
          literal: { value: "unchanged" },
        };
        const first = await fireEventRuleTarget(
          start,
          { ...target, args },
          event,
        );
        const held = await fireEventRuleTarget(start, target, event);
        const overflow = await fireEventRuleTarget(start, target, event);
        expect(first.outcome).toBe("started");
        expect(held.outcome).toBe("held");
        expect(overflow).toMatchObject({
          outcome: "skipped",
          reason: "concurrency_full",
          group: { kind: "event_rule", name: start.eventRuleId },
        });
        if (kind === "step") {
          if (!first.taskId || !held.taskId)
            throw new Error("Expected Task IDs");
          const read = async (taskId: UuidV7) =>
            await unwrapAsync(
              h.apiClient.api.tasks({ taskId }).get({ headers: h.headers }),
            );
          expect(await read(first.taskId)).toMatchObject({
            workItemId: null,
            startedByUserId: null,
            startedBy: { kind: "automation", automationId: start.automationId },
            inputJson: { title: "Fix signup", literal: "unchanged" },
          });
          expect(await read(held.taskId)).toMatchObject({
            status: "waiting_for_concurrency_slot",
          });
        } else {
          if (!first.pipelineRunId || !held.pipelineRunId)
            throw new Error("Expected run IDs");
          const read = async (id: UuidV7) =>
            await unwrapAsync(
              h.apiClient.api["pipeline-executions"]({
                pipelineExecutionId: id,
              }).get({ headers: h.headers }),
            );
          expect(await read(first.pipelineRunId)).toMatchObject({
            workItemId: null,
            input: { title: "Fix signup", literal: "unchanged" },
          });
          expect(await read(held.pipelineRunId)).toMatchObject({
            startedAt: null,
            visits: [],
          });
        }
      },
    );

    concurrentTest(
      `${kind} rejects resolved UTF-8 args over 256 KiB before starting`,
      async () => {
        const { start, target } = await setup(kind);
        const result = await fireEventRuleTarget(
          start,
          {
            ...target,
            args: { title: "event.payload.issue.title" },
          },
          { ...event, payload: { issue: { title: "界".repeat(90_000) } } },
        );
        expect(result).toMatchObject({
          outcome: "failed",
          reason: "ARGS_TOO_LARGE",
          taskId: null,
          pipelineRunId: null,
        });
        expect((await fireEventRuleTarget(start, target, event)).outcome).toBe(
          "started",
        );
      },
    );

    concurrentTest(
      `${kind} accepts exactly 256 KiB and rejects one byte more`,
      async () => {
        const { start, target } = await setup(kind);
        const overhead = new TextEncoder().encode(
          JSON.stringify({ title: "" }),
        ).byteLength;
        const title = "a".repeat(256 * 1024 - overhead);
        const args = { title: "event.payload.issue.title" };
        expect(
          (
            await fireEventRuleTarget(
              start,
              { ...target, args },
              {
                ...event,
                payload: { issue: { title } },
              },
            )
          ).outcome,
        ).toBe("started");
        expect(
          await fireEventRuleTarget(
            start,
            { ...target, args },
            {
              ...event,
              payload: { issue: { title: `${title}a` } },
            },
          ),
        ).toMatchObject({ outcome: "failed", reason: "ARGS_TOO_LARGE" });
      },
    );
  }

  concurrentTest(
    "skip, no target and a missing target create no work",
    async () => {
      const { start } = await setup("step");
      expect(
        await fireEventRuleTarget(start, { kind: "skip" }, event),
      ).toMatchObject({
        outcome: "skipped",
        reason: "skip_target",
        taskId: null,
        pipelineRunId: null,
      });
      expect(await fireEventRuleTarget(start, null, event)).toMatchObject({
        outcome: "skipped",
        reason: "no_target",
      });
      expect(
        await fireEventRuleTarget(
          start,
          { kind: "step", to: "missing" },
          event,
        ),
      ).toMatchObject({
        outcome: "failed",
        reason: "AUTOMATION_STEP_NOT_FOUND",
      });
      expect(
        await fireEventRuleTarget(
          start,
          { kind: "pipeline", to: "missing" },
          event,
        ),
      ).toMatchObject({
        outcome: "failed",
        reason: "AUTOMATION_PIPELINE_NOT_FOUND",
      });
    },
  );
});

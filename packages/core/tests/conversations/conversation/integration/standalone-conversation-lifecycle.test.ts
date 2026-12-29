import type { AutomationDocument } from "@scarn/shared-core/automations";
import { beforeAll, describe, expect } from "bun:test";
import { asc, eq } from "drizzle-orm";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import {
  conversationMessages,
  inboundEventDispatches,
  inboundEvents,
  tasks,
} from "@/lib/db/schema";
import {
  enqueueStandaloneConversationTurn,
  cancelPendingStandaloneConversationTurn,
} from "@/conversations/conversation/application/standalone-conversation-turns";
import { startTaskFromStepDefinition } from "@/tasks/task/application/start-task-from-step-definition";
import { createKeyedConversationHarness } from "tests/pipeline-executions/pipeline-run/integration/keyed-conversation-test-support";
import { projectAutomation } from "tests/pipeline-definitions/automation/integration/automation-runner-test-support";
import { serialTest, unwrapAsync } from "tests/utils";
import { drainOutbox } from "tests/support/drain-outbox";

describe("standalone keyed conversation lifecycle", () => {
  const keyed = createKeyedConversationHarness("standalone-turn-lifecycle");
  const { harness } = keyed;
  const deps = harness.appContext;
  beforeAll(async () => {
    await harness.setUp();
  });

  const setup = async (
    concurrency = { max: 10, waiting: 10 },
    named = false,
  ) => {
    await keyed.drain();
    const { projectId } = harness.requireSetup();
    const stepRef = await keyed.createStep();
    const step = await deps.stepDefinitionRepo.load(stepRef.id);
    if (!step) throw new Error("Expected step");
    const key = harness.uniqueKey("events");
    const group = harness.uniqueKey("shared");
    if (named) {
      await unwrapAsync(
        harness.apiClient.api
          .projects({ projectId })
          ["concurrency-groups"]({ key: group })
          .put(
            { per: "project", max: 1, waiting: 1 },
            { headers: keyed.headers() },
          ),
      );
    }
    await unwrapAsync(
      harness.apiClient.api
        .projects({ projectId })
        .automations({ key })
        .put(
          {
            document: projectAutomation(key, [
              {
                key: "delivery",
                event: "integrations.github.issues",
                concurrency,
                ...(named ? { concurrencyGroups: [group] } : {}),
                next: { routes: [{ kind: "step", to: step.key }] },
              },
            ]) as unknown as AutomationDocument,
          },
          { headers: keyed.headers() },
        ),
    );
    const automation = await deps.automationRepo.findByKey(projectId, key);
    if (!automation) throw new Error("Expected automation");
    const [rule] = await deps.automationEventRuleRepo.listLiveByAutomationId(
      automation.id,
    );
    if (!rule) throw new Error("Expected rule");
    const conversationKey = harness.uniqueKey("thread");
    const eventRule = {
      eventRuleId: rule.id,
      concurrency,
      scope: "",
      concurrencyGroupKeys: rule.concurrencyGroupKeys,
    };
    const enqueue = async (delivery: number, key = conversationKey) =>
      await getDb().transaction(
        async (tx) =>
          await enqueueStandaloneConversationTurn(
            {
              projectId,
              conversationKey: key,
              step,
              automationId: automation.id,
              eventRule,
              inputJson: { delivery },
            },
            deps,
            tx,
          ),
      );
    const loadTurn = async (id: UuidV7) => {
      await drainOutbox(deps, { projectId });
      return await getDb().transaction(
        async (tx) => await deps.standaloneConversationTurnRepo.load(id, tx),
      );
    };
    return {
      projectId,
      step,
      automation,
      eventRule,
      conversationKey,
      enqueue,
      loadTurn,
    };
  };

  const admitted = (
    result: Awaited<ReturnType<typeof enqueueStandaloneConversationTurn>>,
  ) => {
    if (result.outcome === "skipped" || result.outcome === "failed")
      throw result.error;
    return result;
  };

  const cancelTask = async (taskId: UuidV7) =>
    await unwrapAsync(
      harness.apiClient.api
        .tasks({ taskId })
        .cancel.post(undefined, { headers: keyed.headers() }),
    );

  serialTest(
    "four FIFO turns restore the latest session, attribute automation input, and link held dispatches",
    async () => {
      const s = await setup();
      const first = admitted(await s.enqueue(1));
      if (!first.task?.conversationId) throw new Error("Expected first Task");
      const queued = [];
      for (const n of [2, 3, 4]) queued.push(admitted(await s.enqueue(n)));
      expect(queued.map((turn) => turn.task)).toEqual([null, null, null]);
      const eventId = createUuidV7();
      await getDb().insert(inboundEvents).values({
        id: eventId,
        source: "github",
        externalId: createUuidV7(),
        type: "issues",
        schemaVersion: 1,
        payloadJson: {},
        status: "received",
        receivedAt: new Date(),
        processedAt: null,
        reason: null,
      });
      const second = queued[0];
      if (!second) throw new Error("Expected second turn");
      await getDb().insert(inboundEventDispatches).values({
        id: createUuidV7(),
        inboundEventId: eventId,
        projectId: s.projectId,
        automationId: s.automation.id,
        ruleKey: "delivery",
        outcome: "held",
        taskId: null,
        pipelineRunId: null,
        turnId: second.turnId,
        createdAt: new Date(),
      });
      let previous = first.task;
      let session = await keyed.succeedWithSession(
        (await keyed.startTask(previous.id)).claimed,
      );
      for (const turn of queued) {
        const started = await s.loadTurn(turn.turnId);
        if (!started?.taskId) throw new Error("Expected next FIFO Task");
        const task = await deps.taskRepo.load(started.taskId);
        if (!task) throw new Error("Expected Task");
        expect(task).toMatchObject({
          previousTaskId: previous.id,
          workItemId: null,
          pipelineRunId: null,
          conversationId: first.task.conversationId,
          startedByUserId: null,
          startedByAutomationId: s.automation.id,
          startedByEventRuleId: s.eventRule.eventRuleId,
        });
        const start = await keyed.startTask(task.id);
        expect(start.context.restoreSession?.downloadUrl).toBe(
          `https://store.test/get/${session}`,
        );
        session = await keyed.succeedWithSession(start.claimed);
        previous = task;
      }
      const messages = await getDb()
        .select()
        .from(conversationMessages)
        .where(
          eq(conversationMessages.conversationId, first.task.conversationId),
        )
        .orderBy(asc(conversationMessages.id));
      const inputs = messages.filter(
        (message) => message.authorKind === "person",
      );
      expect(
        inputs.map((message) => JSON.parse(message.body) as unknown),
      ).toEqual([1, 2, 3, 4].map((delivery) => ({ delivery })));
      for (const message of inputs) {
        expect(message.authorUserId).toBeNull();
        expect(message.authorExternalJson).toMatchObject({
          provider: "scarn",
          displayName: "Scarn automation",
        });
      }
      const [dispatch] = await getDb()
        .select()
        .from(inboundEventDispatches)
        .where(eq(inboundEventDispatches.inboundEventId, eventId));
      expect(dispatch).toMatchObject({
        outcome: "started",
        taskId: (await s.loadTurn(second.turnId))?.taskId,
      });
    },
    60_000,
  );

  serialTest(
    "pipeline and standalone turns share one FIFO, including an earlier pipeline visit",
    async () => {
      const s = await setup();
      const pipeline = await keyed.publishKeyed(s.step.key);
      const first = admitted(await s.enqueue(1));
      if (!first.task) throw new Error("Expected Task");
      const heldRun = await keyed.start(pipeline, s.conversationKey);
      const last = admitted(await s.enqueue(3));
      expect(last.task).toBeNull();
      expect(await keyed.tasksOfRun(heldRun)).toEqual([]);
      await keyed.succeedWithSession(
        (await keyed.startTask(first.task.id)).claimed,
      );
      const middle = await keyed.onlyTaskOf(heldRun);
      expect((await s.loadTurn(last.turnId))?.taskId).toBeNull();
      await keyed.succeedWithSession(
        (await keyed.startTask(middle.id)).claimed,
      );
      const lastTurn = await s.loadTurn(last.turnId);
      if (!lastTurn?.taskId) throw new Error("Expected final standalone Task");
      expect((await deps.taskRepo.load(lastTurn.taskId))?.previousTaskId).toBe(
        parseUuidV7(middle.id),
      );
      await keyed.succeedWithSession(
        (await keyed.startTask(lastTurn.taskId)).claimed,
      );
    },
    60_000,
  );

  serialTest(
    "pending cancellation and active cancellation advance the mixed queue",
    async () => {
      const s = await setup();
      const first = admitted(await s.enqueue(1));
      const cancelled = admitted(await s.enqueue(2));
      const third = admitted(await s.enqueue(3));
      if (!first.task) throw new Error("Expected first Task");
      expect(
        await getDb().transaction(
          async (tx) =>
            await cancelPendingStandaloneConversationTurn(
              cancelled.turnId,
              deps,
              tx,
            ),
        ),
      ).toBe(true);
      await cancelTask(first.task.id);
      expect(await s.loadTurn(cancelled.turnId)).toMatchObject({
        state: "cancelled",
        taskId: null,
      });
      const started = await s.loadTurn(third.turnId);
      if (!started?.taskId) throw new Error("Expected third Task");
      await cancelTask(started.taskId);
    },
  );

  serialTest(
    "an intervening different-step session does not replace the saved same-step session",
    async () => {
      const s = await setup();
      const first = admitted(await s.enqueue(1));
      if (!first.task) throw new Error("Expected first Task");
      const otherStep = await keyed.createStep();
      const pipeline = await keyed.publishKeyed(otherStep.key);
      const middleRun = await keyed.start(pipeline, s.conversationKey);
      const last = admitted(await s.enqueue(3));
      const saved = await keyed.succeedWithSession(
        (await keyed.startTask(first.task.id)).claimed,
      );
      const middle = await keyed.onlyTaskOf(middleRun);
      expect(middle.previousTaskId).toBeNull();
      await keyed.succeedWithSession(
        (await keyed.startTask(middle.id)).claimed,
      );
      const next = await s.loadTurn(last.turnId);
      if (!next?.taskId) throw new Error("Expected final Task");
      expect((await deps.taskRepo.load(next.taskId))?.previousTaskId).toBe(
        first.task.id,
      );
      const started = await keyed.startTask(next.taskId);
      expect(started.context.restoreSession?.downloadUrl).toBe(
        `https://store.test/get/${saved}`,
      );
      await keyed.succeedWithSession(started.claimed);
    },
    60_000,
  );

  for (const named of [false, true]) {
    serialTest(
      `${named ? "named" : "owner"} max/waiting includes pending reservations and ordinary Task arrivals`,
      async () => {
        const s = await setup(
          named ? { max: 10, waiting: 10 } : { max: 1, waiting: 1 },
          named,
        );
        const first = admitted(await s.enqueue(1));
        const pending = admitted(await s.enqueue(2));
        expect(pending.task).toBeNull();
        expect((await s.enqueue(3)).outcome).toBe("skipped");
        const ordinary = await getDb().transaction(
          async (tx) =>
            await startTaskFromStepDefinition(
              s.step,
              {
                projectId: s.projectId,
                workItemId: null,
                eventRule: s.eventRule,
                inputJson: {},
                executionTimeoutSeconds: null,
                startedByUserId: null,
                startedByAutomationId: s.automation.id,
              },
              deps,
              tx,
            ),
        );
        expect(ordinary.ok).toBe(false);
        if (!first.task) throw new Error("Expected first Task");
        await cancelTask(first.task.id);
        const next = await s.loadTurn(pending.turnId);
        if (!next?.taskId)
          throw new Error("Expected promotion after group release");
        await cancelTask(next.taskId);
        const after = admitted(await s.enqueue(4));
        if (!after.task) throw new Error("Expected released capacity");
        await cancelTask(after.task.id);
      },
    );
  }

  serialTest(
    "parallel same-key arrivals cannot create competing writers",
    async () => {
      const s = await setup();
      const results = await Promise.all(
        [1, 2, 3, 4].map(async (n) => admitted(await s.enqueue(n))),
      );
      expect(results.filter((result) => result.task !== null)).toHaveLength(1);
      const rows = await getDb()
        .select()
        .from(tasks)
        .where(eq(tasks.startedByEventRuleId, s.eventRule.eventRuleId));
      expect(rows).toHaveLength(1);
      for (let turn = 0; turn < 4; turn += 1) {
        await keyed.drain();
        await drainOutbox(deps, { projectId: s.projectId });
      }
      expect(
        await getDb()
          .select()
          .from(tasks)
          .where(eq(tasks.startedByEventRuleId, s.eventRule.eventRuleId)),
      ).toHaveLength(4);
    },
    60_000,
  );
});

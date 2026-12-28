import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { createUuidV7, parseUuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { nodeVisits, tasks } from "@/lib/db/schema";
import { createAppContext } from "@/lib/di";
import { DrizzleStandaloneConversationTurnRepo } from "@/conversations/conversation/infra/drizzle-standalone-conversation-turn-repo";
import {
  createRunnerHarness,
  projectAutomation,
  uniqueKey,
} from "tests/pipeline-definitions/automation/integration/automation-runner-test-support";
import {
  startEventRulePipeline,
  startEventRuleTask,
} from "tests/pipeline-definitions/automation/event-rule-ownership-test-support";
import {
  createPipelineFromDocument,
  singleStepPipelineDocument,
  SINGLE_STEP_NODE_ID,
} from "tests/pipeline-definitions/pipeline-test-support";
import { concurrentTest } from "tests/utils";
import input from "../fixtures/standalone-turns/input.json";

const now = new Date("2026-12-11T10:00:00.000Z");
const repo = new DrizzleStandaloneConversationTurnRepo();

const setup = async () => {
  const h = await createRunnerHarness("standalone-turn-queue");
  const step = await h.createStep("turn");
  const key = uniqueKey("queue");
  await h.publish(projectAutomation(key, [{
    key: "delivery",
    event: "integrations.github.issues",
    concurrency: { max: 10, waiting: 10 },
    next: { routes: [{ kind: "step", to: step.key }] },
  }]));
  const context = createAppContext();
  const automation = await context.automationRepo.findByKey(h.projectId, key);
  if (!automation) throw new Error("Expected automation");
  const [rule] = await context.automationEventRuleRepo.listLiveByAutomationId(automation.id);
  if (!rule) throw new Error("Expected rule");
  const conversationKey = uniqueKey("thread");
  const conversation = await getDb().transaction(async (tx) =>
    await context.conversationRepo.findOrCreateByKey(
      h.projectId, conversationKey, now, tx,
    ),
  );
  const turn = (createdAt = now) => ({
    id: createUuidV7(),
    projectId: h.projectId,
    conversationId: conversation.id,
    stepDefinitionId: step.id,
    startedByAutomationId: automation.id,
    startedByEventRuleId: rule.id,
    concurrencyMax: rule.concurrency.max,
    concurrencyWaiting: rule.concurrency.waiting,
    admissionScope: "",
    concurrencyGroupKeys: [...rule.concurrencyGroupKeys],
    inputJson: input,
    createdAt,
  });
  const start = {
    projectId: h.projectId,
    automationId: automation.id,
    eventRuleId: rule.id,
    concurrency: rule.concurrency,
    concurrencyGroupKeys: rule.concurrencyGroupKeys,
  };
  return { h, step, context, conversation, conversationKey, turn, start };
};

describe("durable standalone conversation intent queue (not dispatch)", () => {
  concurrentTest("stores more than two deliveries without Tasks or a work item", async () => {
    const { h, context, conversation, turn } = await setup();
    await getDb().transaction(async (tx) => {
      await context.conversationRepo.lock(conversation.id, tx);
      const turns = [turn(), turn(), turn(), turn()];
      const first = turns[0];
      if (!first) throw new Error("Expected queued turn");
      for (const each of turns) await repo.create(each, tx);
      expect((await repo.listHeld(conversation.id, tx)).map((each) =>
        each.kind === "standalone" ? each.turnId : each.visitId,
      )).toEqual(turns.map((each) => each.id).sort());
      expect(await repo.load(first.id, tx)).toEqual({
        ...first,
        state: "pending",
        taskId: null,
        reason: null,
        updatedAt: now,
      });
      expect(await tx.select().from(tasks).where(eq(tasks.projectId, h.projectId)))
        .toHaveLength(0);
      expect(conversation.workItemId).toBeNull();
      expect(await context.conversationRepo.deleteUnused([conversation.id], tx)).toBe(0);
    });
  });

  concurrentTest("resolves once, removes cancellation/skip from the queue, preserves history", async () => {
    const { context, conversation, turn } = await setup();
    await getDb().transaction(async (tx) => {
      await context.conversationRepo.lock(conversation.id, tx);
      const first = await repo.create(turn(), tx);
      const second = await repo.create(turn(), tx);
      expect(await repo.finish(first.id, { state: "cancelled" }, now, tx)).toBe(true);
      expect(await repo.finish(first.id, { state: "skipped", reason: "full" }, now, tx))
        .toBe(false);
      expect(await repo.finish(second.id, { state: "skipped", reason: "full" }, now, tx))
        .toBe(true);
      expect(await repo.listHeld(conversation.id, tx)).toEqual([]);
      expect(await repo.load(first.id, tx)).toMatchObject({ state: "cancelled", taskId: null });
      expect(await repo.load(second.id, tx)).toMatchObject({ state: "skipped", reason: "full" });
      expect(await context.conversationRepo.deleteUnused([conversation.id], tx)).toBe(1);
      expect(await repo.load(first.id, tx)).toBeNull();
    });
  });

  concurrentTest("records the eventual standalone Task link exactly once", async () => {
    const { context, conversation, turn, start, step } = await setup();
    const started = await startEventRuleTask(start, step.id);
    if (!started.ok) throw started.error;
    await getDb().transaction(async (tx) => {
      await context.conversationRepo.lock(conversation.id, tx);
      await context.taskRepo.save(started.value.task.withConversation(conversation.id, now), tx);
      const intent = await repo.create(turn(), tx);
      expect(await repo.finish(intent.id, {
        state: "started", taskId: started.value.task.id,
      }, now, tx)).toBe(true);
      expect(await repo.listHeld(conversation.id, tx)).toEqual([]);
      expect(await repo.load(intent.id, tx)).toMatchObject({
        state: "started",
        taskId: started.value.task.id,
        startedByAutomationId: start.automationId,
        startedByEventRuleId: start.eventRuleId,
      });
    });
  });

  concurrentTest("competing terminal updates cannot resolve one intent twice", async () => {
    const { context, conversation, turn } = await setup();
    const intent = await getDb().transaction(async (tx) => {
      await context.conversationRepo.lock(conversation.id, tx);
      return await repo.create(turn(), tx);
    });
    const results = await Promise.all([
      getDb().transaction(async (tx) => {
        await context.conversationRepo.lock(conversation.id, tx);
        return await repo.finish(intent.id, { state: "cancelled" }, now, tx);
      }),
      getDb().transaction(async (tx) => {
        await context.conversationRepo.lock(conversation.id, tx);
        return await repo.finish(intent.id, { state: "skipped", reason: "full" }, now, tx);
      }),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    await getDb().transaction(async (tx) => {
      expect(await repo.listHeld(conversation.id, tx)).toEqual([]);
    });
  });

  concurrentTest("merges real held pipeline visits with standalone intents in FIFO order", async () => {
    const { h, step, context, conversation, conversationKey, turn, start } = await setup();
    const document = singleStepPipelineDocument(uniqueKey("mixed"), step.key);
    const node = document.nodes[SINGLE_STEP_NODE_ID];
    if (!node || node.kind !== "step") throw new Error("Expected step");
    node.conversation = { key: { value: conversationKey } };
    const pipeline = await createPipelineFromDocument(h.apiClient, h.headers, h.projectId, document);
    const live = await startEventRulePipeline(start, pipeline.key);
    const held = await startEventRulePipeline(start, pipeline.key);
    if (live.outcome !== "started" || held.outcome !== "started") {
      throw new Error("Expected admitted pipeline runs");
    }
    await getDb().transaction(async (tx) => {
      await context.conversationRepo.lock(conversation.id, tx);
      const first = await repo.create(turn(new Date(now.getTime() - 1000)), tx);
      const second = await repo.create(turn(new Date(now.getTime() + 1000)), tx);
      const [visit] = await tx.update(nodeVisits).set({ createdAt: now })
        .where(eq(nodeVisits.pipelineRunId, held.run.id)).returning();
      if (!visit) throw new Error("Expected held visit");
      expect(await repo.listHeld(conversation.id, tx)).toEqual([
        { kind: "standalone", turnId: first.id, createdAt: first.createdAt },
        { kind: "pipeline", visitId: parseUuidV7(visit.id), pipelineRunId: held.run.id, createdAt: now },
        { kind: "standalone", turnId: second.id, createdAt: second.createdAt },
      ]);
      await repo.finish(first.id, { state: "cancelled" }, now, tx);
      expect((await repo.listHeld(conversation.id, tx))[0]?.kind).toBe("pipeline");
    });
  });
});

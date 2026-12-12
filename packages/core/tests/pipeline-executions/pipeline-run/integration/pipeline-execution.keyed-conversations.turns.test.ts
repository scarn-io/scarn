import { beforeAll, describe, expect } from "bun:test";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { serialTest, unwrapAsync } from "tests/utils";
import { createKeyedConversationHarness } from "./keyed-conversation-test-support";

/**
 * Turns in a keyed conversation (decision 8 of
 * `docs/plans/slack-mention-pipelines.md`): when a keyed step's Task ends,
 * the oldest visit held for its conversation gets its Task in the same
 * transaction, resuming the session of the Task that just ended.
 */
describe("pipeline keyed conversation turns", () => {
  const keyed = createKeyedConversationHarness("pipeline-keyed-turns");
  const { harness, headers, tasksOfRun, onlyTaskOf, startTask } = keyed;

  beforeAll(async () => {
    await harness.setUp();
  });

  const cancelRun = async (runId: UuidV7) =>
    await unwrapAsync(
      harness.apiClient.api["pipeline-executions"]({
        pipelineExecutionId: runId,
      }).cancel.put(undefined, { headers: headers() }),
    );

  const expectHeld = async (runId: UuidV7, nodeId = "answer") => {
    const run = await harness.getRun(runId);
    expect(harness.visitOf(run, nodeId)).toMatchObject({
      status: "active",
      tasks: [],
    });
  };

  /** Three runs on one thread key: the first gets the Task, the others are held. */
  const startThree = async () => {
    await keyed.drain();
    const step = await keyed.createStep();
    const pipeline = await keyed.publishKeyed(step.key);
    const thread = harness.uniqueKey("thread");
    const first = await keyed.start(pipeline, thread);
    const second = await keyed.start(pipeline, thread);
    const third = await keyed.start(pipeline, thread);
    expect(await tasksOfRun(second)).toEqual([]);
    expect(await tasksOfRun(third)).toEqual([]);
    return { first, second, third, firstTask: await onlyTaskOf(first) };
  };

  serialTest(
    "rule defaults use the same serialized turns and newest saved same-step session",
    async () => {
      await keyed.drain();
      const step = await keyed.createStep();
      const pipeline = await keyed.publish({
        schemaVersion: 1,
        key: harness.uniqueKey("rule-default"),
        inputSchema: {
          type: "object",
          properties: { thread: { type: "string" } },
        },
        start: { to: "answer", args: { thread: "run.input.thread" } },
        nodes: {
          answer: { kind: "step", step: step.key, next: { routes: [{ to: "done" }] } },
          done: { kind: "succeed" },
        },
      });
      const key = harness.uniqueKey("rule");
      const first = await keyed.start(pipeline, "first delivery", key);
      const second = await keyed.start(pipeline, "second delivery", key);
      const firstTask = await onlyTaskOf(first);
      expect(await tasksOfRun(second)).toEqual([]);
      const session = await keyed.succeedWithSession(
        (await startTask(firstTask.id)).claimed,
      );
      const secondTask = await onlyTaskOf(second);
      expect(secondTask).toMatchObject({
        conversationId: firstTask.conversationId,
        previousTaskId: firstTask.id,
      });
      const secondStart = await startTask(secondTask.id);
      expect(secondStart.context.restoreSession?.downloadUrl).toBe(
        `https://store.test/get/${session}`,
      );
      await keyed.succeedWithSession(secondStart.claimed);
      const persons = (await keyed.messagesOf(parseUuidV7(firstTask.conversationId ?? "")))
        .filter((message) => message.authorKind === "person");
      expect(persons.map((message) => JSON.parse(message.body) as unknown)).toEqual([
        { thread: "first delivery" }, { thread: "second delivery" },
      ]);
    },
    60_000,
  );

  serialTest(
    "three runs with one key take turns, oldest first, each resuming the session just saved",
    async () => {
      const { first, second, third, firstTask } = await startThree();

      const firstSession = await keyed.succeedWithSession(
        (await startTask(firstTask.id)).claimed,
      );
      expect((await harness.getRun(first)).runStatus).toBe("succeeded");
      const secondTask = await onlyTaskOf(second);
      expect(secondTask).toMatchObject({
        status: "queued",
        conversationId: firstTask.conversationId,
        previousTaskId: firstTask.id,
      });
      expect(await tasksOfRun(third)).toEqual([]);
      await expectHeld(third);

      const secondStart = await startTask(secondTask.id);
      expect(secondStart.context.restoreSession?.downloadUrl).toBe(
        `https://store.test/get/${firstSession}`,
      );
      await keyed.succeedWithSession(secondStart.claimed);
      expect((await harness.getRun(second)).runStatus).toBe("succeeded");
      const thirdTask = await onlyTaskOf(third);
      expect(thirdTask).toMatchObject({
        status: "queued",
        conversationId: firstTask.conversationId,
        previousTaskId: secondTask.id,
      });

      await keyed.succeedWithSession((await startTask(thirdTask.id)).claimed);
      expect((await harness.getRun(third)).runStatus).toBe("succeeded");
      const persons = (
        await keyed.messagesOf(parseUuidV7(firstTask.conversationId ?? ""))
      ).filter((message) => message.authorKind === "person");
      expect(persons).toHaveLength(3);
    },
    60_000,
  );

  serialTest(
    "two parallel lanes in one run with the same key run one after the other",
    async () => {
      await keyed.drain();
      const pick = await keyed.createStep();
      const lane = await keyed.createStep();
      const pipeline = await keyed.publishKeyedLanes(pick.key, lane.key);
      const runId = await keyed.start(pipeline, harness.uniqueKey("thread"));
      const pickTask = await onlyTaskOf(runId);
      await harness.complete(
        (await startTask(pickTask.id)).claimed,
        "succeeded",
      );

      const lanes = (await tasksOfRun(runId)).filter(
        (task) => task.id !== pickTask.id,
      );
      const [firstLane, ...others] = lanes;
      if (!firstLane || others.length > 0) {
        throw new Error(`Expected one lane Task, got ${String(lanes.length)}`);
      }
      const run = await harness.getRun(runId);
      const held = run.visits.filter(
        (visit) =>
          (visit.nodeId === "left" || visit.nodeId === "right") &&
          visit.tasks.length === 0,
      );
      expect(held).toHaveLength(1);
      expect(held[0]?.status).toBe("active");

      await keyed.succeedWithSession((await startTask(firstLane.id)).claimed);
      const secondLane = (await tasksOfRun(runId)).find(
        (task) => task.id !== pickTask.id && task.id !== firstLane.id,
      );
      expect(secondLane).toMatchObject({
        status: "queued",
        conversationId: firstLane.conversationId,
        previousTaskId: firstLane.id,
      });
      await keyed.succeedWithSession(
        (await startTask(secondLane?.id ?? "")).claimed,
      );
      expect((await harness.getRun(runId)).runStatus).toBe("succeeded");
    },
    60_000,
  );

  serialTest(
    "cancelling a held run lets the next one move up",
    async () => {
      const { second, third, firstTask } = await startThree();

      expect((await cancelRun(second)).runStatus).toBe("cancelled");
      expect(await tasksOfRun(third)).toEqual([]);

      await keyed.succeedWithSession((await startTask(firstTask.id)).claimed);
      expect(await tasksOfRun(second)).toEqual([]);
      expect(await onlyTaskOf(third)).toMatchObject({
        status: "queued",
        previousTaskId: firstTask.id,
      });
      await keyed.succeedWithSession(
        (await startTask((await onlyTaskOf(third)).id)).claimed,
      );
    },
    60_000,
  );

  serialTest(
    "cancelling the run with the turn hands it to the next",
    async () => {
      const { first, second, third, firstTask } = await startThree();

      expect((await cancelRun(first)).runStatus).toBe("cancelled");
      expect(await onlyTaskOf(first)).toMatchObject({ status: "cancelled" });
      const secondTask = await onlyTaskOf(second);
      expect(secondTask).toMatchObject({
        status: "queued",
        conversationId: firstTask.conversationId,
      });
      expect(await tasksOfRun(third)).toEqual([]);

      await keyed.succeedWithSession((await startTask(secondTask.id)).claimed);
      await keyed.succeedWithSession(
        (await startTask((await onlyTaskOf(third)).id)).claimed,
      );
      expect((await harness.getRun(third)).runStatus).toBe("succeeded");
    },
    60_000,
  );

  serialTest(
    "a keyed step waiting for a person keeps the turn until answered, then hands it on once it ends",
    async () => {
      await keyed.drain();
      const step = await keyed.createStep();
      const pipeline = await keyed.publishKeyed(step.key);
      const thread = harness.uniqueKey("thread");
      const first = await keyed.start(pipeline, thread);
      const firstTask = await onlyTaskOf(first);
      const conversationId = parseUuidV7(firstTask.conversationId ?? "");
      const { claimed } = await startTask(firstTask.id);
      await unwrapAsync(
        keyed.taskRunRoutes(claimed).yields.post(
          {
            claimToken: claimed.claimToken,
            message: "Which region?",
            sessionObjectKey: null,
            sessionRestored: null,
          },
          { headers: headers() },
        ),
      );
      const second = await keyed.start(pipeline, thread);
      await expectHeld(second);

      await unwrapAsync(
        harness.apiClient.api
          .conversations({ conversationId })
          .messages.post({ body: "eu-west-1" }, { headers: headers() }),
      );
      expect((await onlyTaskOf(first)).status).toBe("queued");
      await expectHeld(second);

      await keyed.succeedWithSession((await startTask(firstTask.id)).claimed);
      expect((await harness.getRun(first)).runStatus).toBe("succeeded");
      const secondTask = await onlyTaskOf(second);
      expect(secondTask).toMatchObject({
        status: "queued",
        conversationId,
        previousTaskId: firstTask.id,
      });
      await keyed.succeedWithSession((await startTask(secondTask.id)).claimed);
    },
    60_000,
  );
});

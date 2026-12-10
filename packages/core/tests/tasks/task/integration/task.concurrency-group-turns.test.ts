import { describe, expect } from "bun:test";
import { concurrentTest } from "tests/utils";
import { createConcurrencyGroupHarness } from "./concurrency-group-test-support";

/**
 * A paused `turns` Task keeps its place in its step's group; a default-mode
 * Task's hand-over ends it and frees the place for the next one.
 */
describe("Task concurrency groups and turns", () => {
  const { createStep, seedItem, startTask, yieldRun, stateOf } =
    createConcurrencyGroupHarness("task-concurrency-turns");

  const runIdOf = (started: { run: { id: string } | null }) => {
    if (!started.run) {
      throw new Error("Expected the Task to start with a run");
    }
    return started.run.id;
  };

  concurrentTest(
    "a paused turns Task keeps its place, and the waiting one stays waiting",
    async () => {
      const step = await createStep({ max: 1, waiting: 1 }, { maxTurns: 3 });
      const workItemId = await seedItem();
      const first = await startTask(workItemId, step);
      const second = await startTask(workItemId, step);

      await yieldRun(workItemId, runIdOf(first), "Which one?");

      expect((await stateOf(first.task.id)).status).toBe("waiting_for_person");
      expect(await stateOf(second.task.id)).toEqual({
        status: "waiting_for_concurrency_slot",
        runs: [],
      });
    },
  );

  concurrentTest(
    "a default-mode hand-over ends the Task and admits the waiting one",
    async () => {
      const step = await createStep({ max: 1, waiting: 1 });
      const workItemId = await seedItem();
      const first = await startTask(workItemId, step);
      const second = await startTask(workItemId, step);

      await yieldRun(workItemId, runIdOf(first), "Here's what I found.");

      expect((await stateOf(first.task.id)).status).toBe("succeeded");
      expect(await stateOf(second.task.id)).toEqual({
        status: "queued",
        runs: [{ turn: 1, attempt: 1, status: "queued" }],
      });
    },
  );
});

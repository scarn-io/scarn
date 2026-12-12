import { describe, expect, test } from "bun:test";
import type {
  JsonObject,
  StepCatalog,
} from "@scarn/sdk/contracts/pipeline-document";
import { queuedTaskForHeldVisit } from "@/pipeline-executions/pipeline-run/domain/engine/held-visit";
import { ENGINE_ERRORS } from "@/pipeline-executions/pipeline-run/domain/engine/types";
import { RunSimulator } from "./engine-harness";
import { obj } from "./engine-fixture-schema";

const steps: StepCatalog = {
  answer: {
    inputSchema: obj("AnswerInput", { thread: { type: "string" } }),
    resultSchema: obj("AnswerResult", {}),
    errors: [],
    sideEffects: false,
  },
};

/** A run whose `answer` step names its conversation by `key`. */
function keyedRun(key: string | { value: string }, input: JsonObject) {
  return new RunSimulator(
    {
      schemaVersion: 1,
      key: "keyed",
      inputSchema: {
        type: "object",
        properties: { thread: {}, other: {} },
      },
      start: { to: "answer", args: { thread: "run.input.thread" } },
      nodes: {
        answer: {
          kind: "step",
          step: "answer",
          conversation: { key },
          next: { routes: [{ to: "done" }] },
        },
        done: { kind: "succeed" },
      },
    },
    steps,
    input,
  ).start();
}

describe("decide: keyed conversations", () => {
  test.concurrent("a key from the run's input is queued with the Task", () => {
    const run = keyedRun("run.input.thread", { thread: "T-1" });
    expect(run.queued()).toMatchObject([
      { stepKey: "answer", conversationKey: "T-1" },
    ]);
  });

  test.concurrent("a key may read the step's own input", () => {
    const run = keyedRun("input.thread", { thread: "T-2" });
    expect(run.queued()).toMatchObject([{ conversationKey: "T-2" }]);
  });

  test.concurrent("a literal key is used as it is", () => {
    const run = keyedRun({ value: "support" }, { thread: "T-3" });
    expect(run.queued()).toMatchObject([{ conversationKey: "support" }]);
  });

  test.concurrent(
    "a key resolving to nothing, a blank string or a non-string fails the visit",
    () => {
      const inputs: JsonObject[] = [
        {},
        { thread: "T", other: "  " },
        { other: 7 },
      ];
      for (const input of inputs) {
        const run = keyedRun("run.input.other", input);
        expect(run.queued()).toEqual([]);
        expect(run.visits("answer")[0]).toMatchObject({
          status: "failed",
          error: { name: ENGINE_ERRORS.conversationKeyInvalid },
        });
        expect(run.state.run.status).toBe("failed");
      }
    },
  );

  test.concurrent(
    "a held visit queues the Task entering it would have, without its key",
    () => {
      const run = keyedRun("run.input.thread", { thread: "T-4" });
      const [entered] = run.queued();
      if (!entered) {
        throw new Error("Expected entering the step to queue a Task");
      }
      const visit = run.open("answer");
      const held = {
        ...run.state,
        visitTasks: [],
        tasks: [],
        visits: run.state.visits.map((each) =>
          each.id === visit.id
            ? { ...each, taskId: null, conversationId: "conversation" }
            : each,
        ),
      };
      const queued = queuedTaskForHeldVisit(run.document, held, visit.id, {
        newId: () => "new-id",
        now: "2026-10-24T00:01:00Z",
      });
      expect(queued).toEqual({
        ...entered,
        id: "new-id",
        taskId: "new-id",
        conversationKey: null,
      });
    },
  );
});

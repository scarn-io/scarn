import { describe, expect, test } from "bun:test";
import {
  parseUuidV7,
  type ConversationContract,
  type ConversationTaskContract,
} from "@scarn/api/frontend-contracts";
import { buildTask, projectId } from "./tasks-test-support";

const { taskControlsFor } = await import("./task-controls-model");

const conversationId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa920");
const pipelineRunId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa930");
const visitId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa940");
const laterId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa802");

type Status = ConversationTaskContract["status"];

const standalone = (status: Status, kind: "agent" | "code" = "agent") => ({
  ...buildTask({ status, kind, conversationId }),
  visitId: null,
  pipelineRunStatus: null,
});

const pipelineStep = (
  status: Status,
  pipelineRunStatus: "active" | "waiting" | "failed" = "failed",
) => ({
  ...buildTask({ status, pipelineRunId, nodeId: "implement", conversationId }),
  visitId,
  pipelineRunStatus,
});

const conversationTask = (
  overrides: Partial<ConversationTaskContract> = {},
): ConversationTaskContract => ({
  id: buildTask().id,
  origin: "initial",
  status: "waiting_for_person",
  name: null,
  takesTurns: true,
  hasResultSchema: false,
  visitId: null,
  createdAt: "2026-10-01T12:00:00.000Z",
  ...overrides,
});

const conversation = (
  tasks: ConversationTaskContract[],
  overrides: Partial<ConversationContract> = {},
): ConversationContract => ({
  id: conversationId,
  projectId,
  workItemId: null,
  status: "idle",
  latestTaskStatus: tasks.at(-1)?.status ?? null,
  messages: [],
  visit: null,
  endsWith: null,
  createdAt: "2026-10-01T12:00:00.000Z",
  tasks,
  ...overrides,
});

const chat = (status: Status, state: ConversationContract["state"]) =>
  conversation([conversationTask({ status, takesTurns: true })], {
    state,
    capabilities: {
      canReply: true,
      canRetry: true,
      canEnd: false,
      canDelete: true,
    },
  });

const shown = (controls: ReturnType<typeof taskControlsFor>) =>
  [
    controls.cancel && "cancel",
    controls.finish && "finish",
    controls.retry && "retry",
    controls.steer && "steer",
    controls.ask && "ask",
  ].filter(Boolean);

describe("taskControlsFor (decision 23)", () => {
  test("Cancel shows while the latest Task is live, not on a code Task", () => {
    for (const status of ["queued", "running", "waiting_for_turn"] as const) {
      const task = standalone(status);
      expect(
        taskControlsFor({
          task,
          conversation: conversation([conversationTask({ status })]),
          canWriteExecutions: true,
        }).cancel,
      ).toBe(true);
    }
    expect(
      taskControlsFor({
        task: standalone("running", "code"),
        conversation: null,
        canWriteExecutions: true,
      }).cancel,
    ).toBe(false);
  });

  test("Cancel acts on the conversation's latest Task, not the page's", () => {
    const controls = taskControlsFor({
      task: standalone("succeeded"),
      conversation: conversation([
        conversationTask({ status: "succeeded" }),
        conversationTask({
          id: laterId,
          origin: "follow_up",
          status: "running",
        }),
      ]),
      canWriteExecutions: true,
    });
    expect(controls.cancel).toBe(true);
    expect(controls.latestTaskId).toBe(laterId);
  });

  test("Finish shows on a paused turns Task with no result schema", () => {
    const controls = taskControlsFor({
      task: standalone("waiting_for_person"),
      conversation: conversation([conversationTask()]),
      canWriteExecutions: true,
    });
    expect(controls.finish).toEqual({ disabled: false });
  });

  test("Finish is disabled while a message waits for the next turn", () => {
    const controls = taskControlsFor({
      task: standalone("waiting_for_person"),
      conversation: conversation([conversationTask()], { status: "queued" }),
      canWriteExecutions: true,
    });
    expect(controls.finish).toEqual({ disabled: true });
  });

  test("no Finish with a result schema, in default mode or while not paused", () => {
    for (const latest of [
      conversationTask({ hasResultSchema: true }),
      conversationTask({ takesTurns: false }),
      conversationTask({ status: "running" }),
    ]) {
      expect(
        taskControlsFor({
          task: standalone(latest.status),
          conversation: conversation([latest]),
          canWriteExecutions: true,
        }).finish,
      ).toBeNull();
    }
  });

  test("Retry shows after a failure or a Cancel", () => {
    for (const status of ["failed", "cancelled"] as const) {
      expect(
        taskControlsFor({
          task: standalone(status),
          conversation: conversation([conversationTask({ status })]),
          canWriteExecutions: true,
        }).retry,
      ).toBe(true);
    }
    expect(
      taskControlsFor({
        task: standalone("succeeded"),
        conversation: conversation([conversationTask({ status: "succeeded" })]),
        canWriteExecutions: true,
      }).retry,
    ).toBe(false);
  });

  test("never Retry on a pipeline-owned Task; it gets Retry with steering and Ask", () => {
    const controls = taskControlsFor({
      task: pipelineStep("failed"),
      conversation: conversation([
        conversationTask({ status: "failed", visitId }),
      ]),
      canWriteExecutions: true,
    });
    expect(shown(controls)).toEqual(["steer", "ask"]);
    expect(controls.steer).toEqual({
      pipelineRunId,
      visitId,
      blockedReason: null,
    });
  });

  test("Retry with steering works on a step Task that never handed over", () => {
    expect(
      taskControlsFor({
        task: pipelineStep("succeeded"),
        conversation: null,
        canWriteExecutions: true,
      }).steer,
    ).toEqual({
      pipelineRunId,
      visitId,
      blockedReason: null,
    });
  });

  test("Retry with steering is disabled while the pipeline run is open", () => {
    for (const runStatus of ["active", "waiting"] as const) {
      const controls = taskControlsFor({
        task: pipelineStep("succeeded", runStatus),
        conversation: null,
        canWriteExecutions: true,
      });
      expect(controls.steer?.blockedReason).toBe(
        "Available once the run finishes",
      );
      expect(controls.ask).toBe(true);
    }
  });

  test("Ask shows on a standalone step definition's settled Task", () => {
    expect(
      shown(
        taskControlsFor({
          task: standalone("succeeded"),
          conversation: conversation([
            conversationTask({ status: "succeeded" }),
          ]),
          canWriteExecutions: true,
        }),
      ),
    ).toEqual(["ask"]);
  });

  test("a chat shows only Cancel and Retry beside its composer", () => {
    const task = {
      ...buildTask({ conversationId }),
      visitId: null,
      pipelineRunStatus: null,
    };
    expect(
      shown(
        taskControlsFor({
          task: { ...task, status: "running" },
          conversation: chat("running", "running"),
          canWriteExecutions: true,
        }),
      ),
    ).toEqual(["cancel"]);
    expect(
      shown(
        taskControlsFor({
          task: { ...task, status: "waiting_for_person" },
          conversation: chat("waiting_for_person", "waiting"),
          canWriteExecutions: true,
        }),
      ),
    ).toEqual([]);
    expect(
      shown(
        taskControlsFor({
          task: { ...task, status: "cancelled" },
          conversation: chat("cancelled", "ended"),
          canWriteExecutions: true,
        }),
      ),
    ).toEqual(["retry"]);
  });

  test("without executions:write, no controls show", () => {
    expect(
      shown(
        taskControlsFor({
          task: pipelineStep("running"),
          conversation: conversation([
            conversationTask({ status: "running", visitId }),
          ]),
          canWriteExecutions: false,
        }),
      ),
    ).toEqual([]);
  });
});

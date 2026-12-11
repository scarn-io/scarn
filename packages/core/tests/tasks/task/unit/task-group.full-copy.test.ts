import { describe, expect, test } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  ConcurrencyGroupFullError,
  scopedToTask,
} from "@/tasks/task/application/task-group";

const holder = {
  taskId: createUuidV7(),
  name: "Build",
  state: "running" as const,
  href: "runs/tasks/x",
};

describe("ConcurrencyGroupFullError copy", () => {
  test("says the run when the group is keyed by a run with no work item", () => {
    const pipelineRunId = createUuidV7();
    const group = scopedToTask(
      { kind: "step" as const, name: "build", scope: pipelineRunId },
      { pipelineRunId },
    );

    expect(new ConcurrencyGroupFullError(group, [holder.taskId]).message).toBe(
      `The concurrency group of step "build" on this run is full; it is held by Task ${holder.taskId}`,
    );
    expect(
      new ConcurrencyGroupFullError(group, [holder.taskId], [holder]).message,
    ).toBe("Build is running in build on this run. Try again when it ends.");
  });

  test("says the work item when the group is keyed by one", () => {
    const group = scopedToTask(
      { kind: "step" as const, name: "build", scope: createUuidV7() },
      { pipelineRunId: createUuidV7() },
    );

    expect(
      new ConcurrencyGroupFullError(group, [holder.taskId], [holder]).message,
    ).toBe(
      "Build is running in build on this work item. Try again when it ends.",
    );
  });
});

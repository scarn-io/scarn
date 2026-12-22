import { describe, expect, test } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { isOwnRunOutput } from "@/files/project-file/domain/files-actor";

const actorFor = (pipelineRunId: UuidV7 | null) => ({
  kind: "taskRun" as const,
  taskRunId: createUuidV7(),
  projectId: createUuidV7(),
  pipelineRunId,
  claimedByUserId: createUuidV7(),
  grants: [],
});

describe("isOwnRunOutput", () => {
  test("covers every step's output in the run's own pipeline run", () => {
    const actor = actorFor(createUuidV7());
    const sibling = {
      projectId: actor.projectId,
      taskRunId: createUuidV7(),
      pipelineRunId: actor.pipelineRunId,
    };
    expect(isOwnRunOutput(actor, sibling)).toBe(true);
    expect(
      isOwnRunOutput(actor, { ...sibling, pipelineRunId: createUuidV7() }),
    ).toBe(false);
    expect(isOwnRunOutput(actor, { ...sibling, pipelineRunId: null })).toBe(
      false,
    );
    expect(
      isOwnRunOutput(actor, { ...sibling, projectId: createUuidV7() }),
    ).toBe(false);
  });

  test("outside a pipeline run covers only the run's own outputs", () => {
    const actor = actorFor(null);
    expect(
      isOwnRunOutput(actor, {
        projectId: actor.projectId,
        taskRunId: actor.taskRunId,
        pipelineRunId: null,
      }),
    ).toBe(true);
    expect(
      isOwnRunOutput(actor, {
        projectId: actor.projectId,
        taskRunId: createUuidV7(),
        pipelineRunId: null,
      }),
    ).toBe(false);
  });
});

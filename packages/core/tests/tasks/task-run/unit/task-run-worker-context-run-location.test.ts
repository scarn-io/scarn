import { describe, expect, test } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { resolveRunLocation } from "@/tasks/task-run/application/task-run-worker-context-run-location";

const taskId = createUuidV7();
const pipelineRunId = createUuidV7();
const standalone = {
  project: { slug: "demo" },
  ownerUsername: "alice",
  pipelineStep: null,
  appUrl: "https://app.test",
};
const inPipeline = {
  ...standalone,
  pipelineStep: { pipelineRunId, nodeId: "fix-bug", stepKey: "fix" },
};

describe("resolveRunLocation", () => {
  test("a standalone run links to its Task's page", () => {
    expect(resolveRunLocation({ taskId }, standalone)).toEqual({
      projectPath: "alice/demo",
      run: {
        taskId,
        pipelineRunId: null,
        nodeId: null,
        taskRunUrl: `https://app.test/alice/demo/runs/tasks/${taskId}`,
      },
    });
  });

  test("a pipeline step's run links to its pipeline run on the node, not the step key", () => {
    expect(resolveRunLocation({ taskId }, inPipeline).run).toEqual({
      taskId,
      pipelineRunId,
      nodeId: "fix-bug",
      taskRunUrl: `https://app.test/alice/demo/runs/${pipelineRunId}?step=fix-bug`,
    });
  });

  test("the link encodes the project path and the node", () => {
    const location = resolveRunLocation(
      { taskId },
      {
        ...inPipeline,
        project: { slug: "démo" },
        ownerUsername: "al ice",
        pipelineStep: { pipelineRunId, nodeId: "fix & test", stepKey: "fix" },
      },
    );
    expect(location.projectPath).toBe("al ice/démo");
    expect(location.run.taskRunUrl).toBe(
      `https://app.test/al%20ice/d%C3%A9mo/runs/${pipelineRunId}?step=fix+%26+test`,
    );
  });

  test("there is no link without an app URL, but the ids stay", () => {
    expect(
      resolveRunLocation({ taskId }, { ...inPipeline, appUrl: null }),
    ).toEqual({
      projectPath: "alice/demo",
      run: { taskId, pipelineRunId, nodeId: "fix-bug", taskRunUrl: null },
    });
  });

  test("there is no link while the owner has no username", () => {
    expect(
      resolveRunLocation(
        { taskId },
        { ...inPipeline, ownerUsername: undefined },
      ),
    ).toEqual({
      projectPath: null,
      run: { taskId, pipelineRunId, nodeId: "fix-bug", taskRunUrl: null },
    });
  });
});

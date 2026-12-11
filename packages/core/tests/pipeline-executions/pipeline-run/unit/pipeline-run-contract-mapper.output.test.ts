import { describe, expect, test } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import type { AnyJsonObject } from "@/common/contracts/json";
import {
  projectPipelineRunsToContracts,
  type PipelineRunReadDeps,
} from "@/pipeline-executions/pipeline-run/application/pipeline-run-contract-mapper";
import { PipelineRunEntity } from "@/pipeline-executions/pipeline-run/domain/pipeline-run-entity";
import { fixedTimeProvider } from "tests/utils";

const run = (outputJson: AnyJsonObject | null) =>
  PipelineRunEntity.create({
    projectId: createUuidV7(),
    workItemId: null,
    pipelineGraphId: createUuidV7(),
    pipelineGraphVersionId: createUuidV7(),
    status: outputJson === null ? "active" : "succeeded",
    inputJson: {},
    outputJson,
    createdAt: new Date("2026-11-01T00:00:00.000Z"),
    updatedAt: new Date("2026-11-01T00:00:00.000Z"),
  });

const deps = {
  pipelineRunRepo: { loadHistories: () => Promise.resolve(new Map()) },
  pipelineGraphVersionRepo: { loadMany: () => Promise.resolve([]) },
  nodeVisitQuestionRepo: { loadByRunIds: () => Promise.resolve(new Map()) },
  taskRunSnapshotReader: { loadMany: () => Promise.resolve([]) },
  workItemTitleReader: {
    loadTitlesByWorkItemIds: () => Promise.resolve(new Map()),
  },
  usernameReader: { loadUsernamesByUserId: () => Promise.resolve(new Map()) },
  automationRepo: { loadMany: () => Promise.resolve([]) },
  timeProvider: fixedTimeProvider(new Date("2026-11-02T00:00:00.000Z")),
} as unknown as PipelineRunReadDeps;

describe("pipeline run contract output", () => {
  test("carries the run's output, null until it has one", async () => {
    const [succeeded, active] = await projectPipelineRunsToContracts(
      [
        run({ summary: "Fixed", prUrl: "https://example.test/pr/1" }),
        run(null),
      ],
      deps,
    );

    expect(succeeded?.output).toEqual({
      summary: "Fixed",
      prUrl: "https://example.test/pr/1",
    });
    expect(active?.output).toBeNull();
  });
});

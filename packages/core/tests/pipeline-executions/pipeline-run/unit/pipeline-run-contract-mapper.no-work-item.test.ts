import { describe, expect, test } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import {
  projectPipelineRunsToContracts,
  type PipelineRunReadDeps,
} from "@/pipeline-executions/pipeline-run/application/pipeline-run-contract-mapper";
import { PipelineRunEntity } from "@/pipeline-executions/pipeline-run/domain/pipeline-run-entity";
import { fixedTimeProvider } from "tests/utils";

const run = (workItemId: UuidV7 | null) =>
  PipelineRunEntity.create({
    projectId: createUuidV7(),
    workItemId,
    pipelineGraphId: createUuidV7(),
    pipelineGraphVersionId: createUuidV7(),
    status: "active",
    inputJson: { ticket: "ENG-1" },
    createdAt: new Date("2026-11-01T00:00:00.000Z"),
    updatedAt: new Date("2026-11-01T00:00:00.000Z"),
  });

const readDeps = (titles: Map<UuidV7, string>) => {
  const titleCalls: UuidV7[][] = [];
  const deps = {
    pipelineRunRepo: { loadHistories: () => Promise.resolve(new Map()) },
    pipelineGraphVersionRepo: { loadMany: () => Promise.resolve([]) },
    nodeVisitQuestionRepo: { loadByRunIds: () => Promise.resolve(new Map()) },
    taskRunSnapshotReader: { loadMany: () => Promise.resolve([]) },
    workItemTitleReader: {
      loadTitlesByWorkItemIds: (ids: readonly UuidV7[]) => {
        titleCalls.push([...ids]);
        return Promise.resolve(titles);
      },
    },
    usernameReader: {
      loadUsernamesByUserId: () => Promise.resolve(new Map()),
    },
    automationRepo: { loadMany: () => Promise.resolve([]) },
    timeProvider: fixedTimeProvider(new Date("2026-11-02T00:00:00.000Z")),
  } as unknown as PipelineRunReadDeps;
  return { deps, titleCalls };
};

describe("pipeline run contract without a work item", () => {
  test("has a null work item title and carries the run's input", async () => {
    const workItemId = createUuidV7();
    const { deps, titleCalls } = readDeps(new Map([[workItemId, "Fix login"]]));

    const [attached, unattached] = await projectPipelineRunsToContracts(
      [run(workItemId), run(null)],
      deps,
    );

    expect(attached).toMatchObject({
      workItemId,
      workItemTitle: "Fix login",
      input: { ticket: "ENG-1" },
    });
    expect(unattached).toMatchObject({
      workItemId: null,
      workItemTitle: null,
      input: { ticket: "ENG-1" },
    });
    expect(titleCalls).toEqual([[workItemId]]);
  });
});

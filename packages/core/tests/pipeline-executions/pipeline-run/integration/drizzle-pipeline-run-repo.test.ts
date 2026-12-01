/**
 * `DrizzlePipelineRunRepo.create`/`save` return the row their own statement
 * wrote (`RETURNING`); each must equal what a fresh `load` reads.
 */
import { beforeAll, describe, expect } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { PersistenceError } from "@/lib/errors";
import { PipelineRunEntity } from "@/pipeline-executions/pipeline-run/domain/pipeline-run-entity";
import { DrizzlePipelineRunRepo } from "@/pipeline-executions/pipeline-run/infra/drizzle-pipeline-run-repo";
import { concurrentTest } from "tests/utils";
import {
  createRunsProject,
  seedPipeline,
  seedWorkItem,
} from "../../project-runs/integration/project-runs-test-support";

const repo = new DrizzlePipelineRunRepo();
const NOW = new Date("2026-06-15T12:00:00.000Z");

describe("DrizzlePipelineRunRepo writes", () => {
  let newRun: () => PipelineRunEntity;

  beforeAll(async () => {
    const { projectId } = await createRunsProject();
    const pipeline = await seedPipeline(projectId, "Repo writes");
    const workItem = await seedWorkItem({ projectId });
    newRun = () =>
      PipelineRunEntity.create({
        projectId,
        workItemId: workItem.id,
        pipelineGraphId: pipeline.id,
        pipelineGraphVersionId: pipeline.versionId,
        status: "active",
        startedAt: NOW,
      });
  });

  const loadJSON = async (id: UuidV7) => {
    const loaded = await repo.load(id);
    if (!loaded) {
      throw new Error(`pipeline run ${id} not found`);
    }
    return loaded.toJSON();
  };

  concurrentTest(
    "create returns the run a load reads, with its defaulted columns",
    async () => {
      const created = await repo.create(newRun());

      expect(created.createdAt).toBeInstanceOf(Date);
      expect(created.toJSON()).toEqual(await loadJSON(created.id));
    },
  );

  concurrentTest("save returns the run a load reads", async () => {
    const created = await repo.create(newRun());

    const saved = await repo.save(
      created.withPatch(
        {
          status: "failed",
          endNodeId: "end",
          error: { name: "Boom", message: "it broke" },
          completedAt: NOW.toISOString(),
        },
        NOW,
      ),
    );

    expect(saved.status).toBe("failed");
    expect(saved.toJSON()).toEqual(await loadJSON(created.id));
  });

  concurrentTest("save of a run with no row throws", async () => {
    const missing = PipelineRunEntity.rehydrate({
      ...newRun().toJSON(),
      id: createUuidV7(),
    });

    let thrown = null;
    try {
      await repo.save(missing);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(PersistenceError);
  });
});

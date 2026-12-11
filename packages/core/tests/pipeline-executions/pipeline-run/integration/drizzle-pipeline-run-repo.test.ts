/**
 * `DrizzlePipelineRunRepo.create`/`save` return the row their own statement
 * wrote (`RETURNING`); each must equal what a fresh `load` reads.
 */
import { beforeAll, describe, expect } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { automationSchedules, automations } from "@/lib/db/schema";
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
  let newDetachedRun: (scheduledFor: Date) => PipelineRunEntity;

  beforeAll(async () => {
    const { projectId } = await createRunsProject();
    const pipeline = await seedPipeline(projectId, "Repo writes");
    const workItem = await seedWorkItem({ projectId });
    const automationId = createUuidV7();
    const scheduleId = createUuidV7();
    await getDb()
      .insert(automations)
      .values({
        id: automationId,
        projectId,
        key: `nightly-${crypto.randomUUID()}`,
        scope: "project",
        enabled: true,
      });
    await getDb().insert(automationSchedules).values({
      id: scheduleId,
      automationId,
      key: "nightly",
      cron: "0 3 * * *",
      timezone: "UTC",
      concurrencyMax: 1,
      concurrencyWaiting: 0,
      nextRunAt: NOW,
    });
    newRun = () =>
      PipelineRunEntity.create({
        projectId,
        workItemId: workItem.id,
        pipelineGraphId: pipeline.id,
        pipelineGraphVersionId: pipeline.versionId,
        status: "active",
        inputJson: { issue: "EXAMPLE-1" },
        startedAt: NOW,
      });
    newDetachedRun = (scheduledFor) =>
      PipelineRunEntity.create({
        projectId,
        workItemId: null,
        pipelineGraphId: pipeline.id,
        pipelineGraphVersionId: pipeline.versionId,
        status: "active",
        inputJson: { labels: ["bug"], options: { limit: 3 } },
        startedByAutomationId: automationId,
        startedByScheduleId: scheduleId,
        scheduledFor,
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

  concurrentTest(
    "a run on a work item round-trips with its input",
    async () => {
      const created = await repo.create(newRun());

      const loaded = await loadJSON(created.id);
      expect(loaded.workItemId).toBe(created.workItemId);
      expect(loaded.inputJson).toEqual({ issue: "EXAMPLE-1" });
      expect(loaded.startedByScheduleId).toBeNull();
      expect(loaded.scheduledFor).toBeNull();
    },
  );

  concurrentTest(
    "a run with no work item round-trips with its input and schedule",
    async () => {
      const scheduledFor = new Date("2026-06-15T03:00:00.000Z");
      const run = newDetachedRun(scheduledFor);
      const created = await repo.create(run);

      expect(created.toJSON()).toEqual(await loadJSON(created.id));
      const loaded = await loadJSON(created.id);
      expect(loaded.workItemId).toBeNull();
      expect(loaded.inputJson).toEqual({
        labels: ["bug"],
        options: { limit: 3 },
      });
      expect(loaded.startedByScheduleId).toBe(run.startedByScheduleId);
      expect(loaded.scheduledFor).toEqual(scheduledFor);
    },
  );

  concurrentTest("a schedule owns at most one run per cron time", async () => {
    const scheduledFor = new Date("2026-06-16T03:00:00.000Z");
    await repo.create(newDetachedRun(scheduledFor));

    let thrown = null;
    try {
      await repo.create(newDetachedRun(scheduledFor));
    } catch (error) {
      thrown = error;
    }

    expect(thrown).not.toBeNull();
  });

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

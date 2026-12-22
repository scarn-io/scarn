import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import {
  nodeVisits,
  pipelineGraphVersions,
  pipelineGraphs,
  pipelineRuns,
  taskArtifactBundles,
  taskArtifacts,
  taskRuns,
  tasks,
} from "@/lib/db/schema";
import {
  agentTaskInstructionColumns,
  seedWorkItem,
} from "tests/lib/db/seed-task-prerequisites";

/**
 * Seeds the rows `/runs` reads straight through Drizzle: pipelines, their
 * runs, step visits with a Task and Task run each, and artifacts.
 */
export const createRunOutputsSeeder = (projectId: UuidV7) => {
  const db = getDb();
  let workItemId: UuidV7 | undefined;

  const workItem = async (): Promise<UuidV7> => {
    workItemId ??= await seedWorkItem(projectId);
    return workItemId;
  };

  const pipeline = async (name: string, key = `p_${crypto.randomUUID()}`) => {
    const pipelineGraphId = createUuidV7();
    const versionId = createUuidV7();
    await db
      .insert(pipelineGraphs)
      .values({ id: pipelineGraphId, projectId, key, name });
    await db.insert(pipelineGraphVersions).values({
      id: versionId,
      pipelineGraphId,
      version: 1,
      definitionJson: {},
      schemaVersion: 1,
      contentHash: crypto.randomUUID(),
    });
    return { pipelineGraphId, versionId, key };
  };

  const pipelineRun = async (
    graph: { pipelineGraphId: UuidV7; versionId: UuidV7 },
    startedAt: Date,
  ): Promise<UuidV7> => {
    const pipelineRunId = createUuidV7();
    await db.insert(pipelineRuns).values({
      id: pipelineRunId,
      projectId,
      workItemId: await workItem(),
      pipelineGraphId: graph.pipelineGraphId,
      pipelineGraphVersionId: graph.versionId,
      status: "active",
      inputJson: {},
      startedAt,
    });
    return pipelineRunId;
  };

  /**
   * A Task and its first run, in a pipeline run when `visit` is given; or,
   * with `next`, that Task's run of turn `next.turn`.
   */
  const taskRun = async (
    options: {
      name?: string | null;
      startedAt?: Date;
      next?: { taskId: UuidV7; turn: number };
      visit?: { pipelineRunId: UuidV7; nodeKey: string };
    } = {},
  ): Promise<{ taskId: UuidV7; taskRunId: UuidV7 }> => {
    const taskId = options.next?.taskId ?? createUuidV7();
    const taskRunId = createUuidV7();
    if (!options.next) {
      await db.insert(tasks).values({
        id: taskId,
        projectId,
        workItemId: await workItem(),
        ...agentTaskInstructionColumns,
        name: options.name ?? null,
        status: "queued",
        schemaVersion: 1,
      });
    }
    await db.insert(taskRuns).values({
      id: taskRunId,
      taskId,
      projectId,
      turn: options.next?.turn ?? 1,
      attempt: 1,
      status: "succeeded",
      startedAt: options.startedAt ?? new Date(),
    });
    if (options.visit && !options.next) {
      await db.insert(nodeVisits).values({
        id: createUuidV7(),
        pipelineRunId: options.visit.pipelineRunId,
        nodeId: options.visit.nodeKey,
        nodeKind: "step",
        transitionJson: { kind: "start", index: 0 },
        schemaVersion: 1,
        status: "succeeded",
        inputJson: {},
        taskId,
        createdAt: new Date(),
      });
    }
    return { taskId, taskRunId };
  };

  const artifact = async (
    taskRunId: UuidV7,
    relativeStorePath: string,
    createdAt: Date,
    options: {
      expired?: boolean;
      deleted?: boolean;
      bundleId?: UuidV7;
    } = {},
  ): Promise<UuidV7> => {
    const id = createUuidV7();
    const objectKey = `artifacts/${projectId}/${taskRunId}/${relativeStorePath}`;
    const gone = options.expired === true || options.deleted === true;
    await db.insert(taskArtifacts).values({
      id,
      taskRunId,
      projectId,
      relativeStorePath,
      objectKey: gone ? null : objectKey,
      storeRef: gone ? null : `s3://bucket/${objectKey}`,
      sizeBytes: gone ? null : 10,
      contentType: gone ? null : "text/plain",
      createdAt,
      deletedAt: options.deleted ? createdAt : null,
      bundleId: options.bundleId ?? null,
    });
    return id;
  };

  const bundle = async (taskRunId: UuidV7, name: string): Promise<UuidV7> => {
    const id = createUuidV7();
    await db.insert(taskArtifactBundles).values({
      id,
      projectId,
      taskRunId,
      name,
      rootPath: name,
      entryPath: "index.html",
      status: "ready",
    });
    return id;
  };

  return { pipeline, pipelineRun, taskRun, artifact, bundle };
};

/**
 * The Environments page's reads: which active steps (and the active
 * pipelines that pin them) name each environment, the environment the
 * project's chat defaults name, and each environment's run numbers.
 */
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  environmentVersions,
  pipelineGraphs,
  pipelineGraphVersionSteps,
  projects,
  stepDefinitions,
  taskExecutionConfigs,
  taskRuns,
} from "@scarn/core/lib/db/schema";
import type {
  EnvironmentRunStats,
  EnvironmentStepAssignment,
} from "../application/environment-repo";

const namedEnvironmentSql = sql<string>`${taskExecutionConfigs.environmentJson} ->> 'name'`;

/**
 * One entry per environment name and step key with an active version naming
 * it. `stepKind` is the highest such version's; `pipelines` are the
 * unarchived pipelines whose current version pins one of those versions.
 */
export const listStepAssignments = async (
  projectId: UuidV7,
  dbExecutor?: DbExecutor,
): Promise<EnvironmentStepAssignment[]> => {
  const db = dbExecutor ?? getDb();
  const rows = await db
    .select({
      environmentName: namedEnvironmentSql,
      stepKey: stepDefinitions.key,
      stepKind: stepDefinitions.kind,
      pipelineId: pipelineGraphs.id,
      pipelineName: pipelineGraphs.name,
    })
    .from(stepDefinitions)
    .innerJoin(
      taskExecutionConfigs,
      eq(taskExecutionConfigs.id, stepDefinitions.taskExecutionConfigId),
    )
    .leftJoin(
      pipelineGraphVersionSteps,
      eq(pipelineGraphVersionSteps.stepDefinitionId, stepDefinitions.id),
    )
    .leftJoin(
      pipelineGraphs,
      and(
        eq(
          pipelineGraphs.currentVersionId,
          pipelineGraphVersionSteps.pipelineGraphVersionId,
        ),
        eq(pipelineGraphs.projectId, projectId),
        isNull(pipelineGraphs.archivedAt),
      ),
    )
    .where(
      and(
        eq(stepDefinitions.projectId, projectId),
        eq(stepDefinitions.status, "active"),
        sql`${taskExecutionConfigs.environmentJson} ->> 'kind' = 'named'`,
      ),
    )
    .orderBy(
      asc(namedEnvironmentSql),
      asc(stepDefinitions.key),
      desc(stepDefinitions.version),
      asc(pipelineGraphs.name),
    );

  const byStep = new Map<string, EnvironmentStepAssignment>();
  for (const row of rows) {
    const id = JSON.stringify([row.environmentName, row.stepKey]);
    let entry = byStep.get(id);
    if (!entry) {
      entry = {
        environmentName: row.environmentName,
        stepKey: row.stepKey,
        stepKind: row.stepKind,
        pipelines: [],
      };
      byStep.set(id, entry);
    }
    if (
      row.pipelineId !== null &&
      row.pipelineName !== null &&
      !entry.pipelines.some((pipeline) => pipeline.id === row.pipelineId)
    ) {
      entry.pipelines.push({
        id: parseUuidV7(row.pipelineId),
        name: row.pipelineName,
      });
    }
  }
  return [...byStep.values()];
};

/** The environment name the project's chat defaults use, if it names one. */
export const findChatDefaultsEnvironmentName = async (
  projectId: UuidV7,
  dbExecutor?: DbExecutor,
): Promise<string | null> => {
  const db = dbExecutor ?? getDb();
  const [row] = await db
    .select({
      name: sql<
        string | null
      >`${projects.chatDefaultsJson} #>> '{environment,name}'`,
    })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return row?.name ?? null;
};

/**
 * Run numbers per environment, across all its versions, in one grouped
 * query. A run counts as running while its status is `running` and its
 * lease and deadline haven't lapsed at `now`; the other numbers cover runs
 * created at or after `since`. Start time is `runtime_start_ms`, stored when
 * the runtime is first reported ready under a claim and kept after the claim
 * is released, so finished runs count. Environments with no such runs are
 * absent.
 * The project repeated in the `running` branch lets the planner OR
 * `task_runs_project_created_at_idx` with the partial
 * `task_runs_project_running_created_at_idx` rather than a seq scan.
 */
export const listRunStats = async (
  projectId: UuidV7,
  { now, since }: { now: Date; since: Date },
  dbExecutor?: DbExecutor,
): Promise<EnvironmentRunStats[]> => {
  const db = dbExecutor ?? getDb();
  const boundNow = sql`${now.toISOString()}::timestamptz`;
  const boundSince = sql`${since.toISOString()}::timestamptz`;
  const inWindow = sql`${taskRuns.createdAt} >= ${boundSince}`;
  const sampled = sql`${inWindow} and ${taskRuns.runtimeStartMs} is not null`;
  const rows = await db
    .select({
      environmentId: environmentVersions.environmentId,
      runningNow: sql<number>`count(*) filter (where ${taskRuns.status} = 'running'
        and (${taskRuns.leaseExpiresAt} is null or ${taskRuns.leaseExpiresAt} > ${boundNow})
        and (${taskRuns.executionDeadlineAt} is null or ${taskRuns.executionDeadlineAt} > ${boundNow}))::int`,
      runs7d: sql<number>`count(*) filter (where ${inWindow})::int`,
      p50StartMs: sql<
        number | null
      >`(percentile_cont(0.5) within group (order by ${taskRuns.runtimeStartMs}) filter (where ${sampled}))::float8`,
      startSamples: sql<number>`count(*) filter (where ${sampled})::int`,
    })
    .from(taskRuns)
    .innerJoin(
      environmentVersions,
      eq(environmentVersions.id, taskRuns.environmentVersionId),
    )
    .where(
      and(
        eq(taskRuns.projectId, projectId),
        sql`(${inWindow} or (${taskRuns.status} = 'running' and ${taskRuns.projectId} = ${projectId}))`,
      ),
    )
    .groupBy(environmentVersions.environmentId);
  return rows.map((row) => ({
    environmentId: parseUuidV7(row.environmentId),
    runningNow: row.runningNow,
    runs7d: row.runs7d,
    p50StartMs: row.p50StartMs,
    startSamples: row.startSamples,
  }));
};

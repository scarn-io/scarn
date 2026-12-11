import type { Logger } from "@scarn/observability/logging";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { ConversationRepo } from "@scarn/core/conversations/conversation/application/conversation-repo";
import type { SlackThreadRepo } from "@scarn/core/integrations/slack-events/application/slack-thread-repo";
import { slackThreadsCreatedBefore } from "@scarn/core/integrations/slack-events/domain/slack-thread";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { UserNotificationRepo } from "@scarn/core/notifications/user-notification/application/user-notification-repo";
import type { PipelineRunRepo } from "@scarn/core/pipeline-executions/pipeline-run/application/pipeline-run-repo";
import {
  deleteRunStorage,
  type DeleteRunStorageDeps,
} from "@scarn/core/tasks/storage-sweep/application/delete-run-storage";
import {
  scheduleStorageSweeps,
  type ScheduleStorageSweepsDeps,
} from "@scarn/core/tasks/storage-sweep/application/schedule-storage-sweeps";
import type { SweptRun } from "@scarn/core/tasks/storage-sweep/domain/storage-sweep";
import type { TaskRunRepo } from "@scarn/core/tasks/task-run/application/task-run-repo";
import {
  releaseTaskRunSessions,
  type TaskRunSessionsDeps,
} from "@scarn/core/tasks/task-run/application/task-run-sessions";
import {
  pipelineRunsEndedBefore,
  type LockedPrunablePipelineRun,
  type PrunablePipelineRun,
} from "../domain/pipeline-run-retention";

const DEFAULT_BATCH_SIZE = 50;
const DEFAULT_MAX_BATCHES = 50;

export type PrunePipelineRunsDeps = ScheduleStorageSweepsDeps &
  Omit<TaskRunSessionsDeps, "taskRunRepo"> & {
    pipelineRunRepo: Pick<
      PipelineRunRepo,
      "listPrunable" | "lockPrunable" | "deleteMany"
    >;
    taskRunRepo: Pick<TaskRunRepo, "listByTaskId"> &
      TaskRunSessionsDeps["taskRunRepo"];
    userNotificationRepo: Pick<
      UserNotificationRepo,
      "deleteByTaskIds" | "deleteByPipelineRunIds"
    >;
    conversationRepo: Pick<ConversationRepo, "deleteUnused">;
    slackThreadRepo: Pick<SlackThreadRepo, "deleteWithoutRuns">;
    objectStore: DeleteRunStorageDeps["objectStore"];
    timeProvider: TimeProvider;
    logger?: Logger | undefined;
    /** Runs deleted per batch (one transaction each). Defaults to 50. */
    batchSize?: number | undefined;
    /** Max batches per invocation. Defaults to 50. */
    maxBatches?: number | undefined;
    dbExecutor?: DbExecutor | undefined;
  };

export type PrunePipelineRunsResult = {
  /** Pipeline runs deleted. */
  deleted: number;
  /** Batches that deleted at least one run. */
  batches: number;
};

const groupByProject = (runs: LockedPrunablePipelineRun[]) => {
  const byProject = new Map<
    UuidV7,
    { pipelineRunIds: UuidV7[]; taskIds: UuidV7[] }
  >();
  for (const run of runs) {
    const group = byProject.get(run.projectId) ?? {
      pipelineRunIds: [],
      taskIds: [],
    };
    group.pipelineRunIds.push(run.id);
    group.taskIds.push(...run.taskIds);
    byProject.set(run.projectId, group);
  }
  return byProject;
};

/**
 * SCHEDULED maintenance use case (no auth actor), run daily beside the
 * scheduled-Task prune: deletes pipeline runs that ended more than
 * `PIPELINE_RUN_RETENTION_DAYS` ago (`pipeline-run-retention.ts`), oldest
 * first, in bounded batches, each in one transaction that follows the
 * deletion contract (docs/adr/0003-conversation-deletion-contract.md): a
 * storage sweep per step Task run, its saved sessions taken off the meter,
 * the runs' and step Tasks' notifications, then the runs (with visits, lanes
 * and step Tasks with their runs, by cascade), then the step Tasks'
 * conversations no other Task uses, then the runs' Slack threads that have
 * no runs left and are older than `SLACK_THREAD_RETENTION_DAYS`. After each commit the Task runs' stored
 * objects are deleted best-effort; the sweeps delete them again later.
 * Idempotent: a second call finds nothing more to delete.
 */
export const prunePipelineRuns = async (
  deps: PrunePipelineRunsDeps,
): Promise<PrunePipelineRunsResult> => {
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE;
  const maxBatches = deps.maxBatches ?? DEFAULT_MAX_BATCHES;
  const db = deps.dbExecutor ?? getDb();
  const now = deps.timeProvider.now();
  const endedBefore = pipelineRunsEndedBefore(now);
  const threadsCreatedBefore = slackThreadsCreatedBefore(now);

  const deleteBatch = async (candidates: PrunablePipelineRun[]) =>
    await db.transaction(async (tx) => {
      const locked = await deps.pipelineRunRepo.lockPrunable(
        candidates.map((run) => run.id),
        endedBefore,
        tx,
      );
      const swept: SweptRun[] = [];
      for (const run of locked) {
        for (const taskId of run.taskIds) {
          const taskRuns = await deps.taskRunRepo.listByTaskId(taskId, tx);
          swept.push(
            ...taskRuns.map((taskRun) => ({
              projectId: taskRun.projectId,
              taskRunId: taskRun.id,
            })),
          );
          await releaseTaskRunSessions(taskRuns, deps, tx);
        }
      }
      await scheduleStorageSweeps(swept, deps, tx);
      for (const [projectId, group] of groupByProject(locked)) {
        await deps.userNotificationRepo.deleteByTaskIds(
          { projectId, taskIds: group.taskIds },
          tx,
        );
        await deps.userNotificationRepo.deleteByPipelineRunIds(
          { projectId, pipelineRunIds: group.pipelineRunIds },
          tx,
        );
      }
      const deleted = await deps.pipelineRunRepo.deleteMany(
        locked.map((run) => run.id),
        tx,
      );
      await deps.conversationRepo.deleteUnused(
        [...new Set(locked.flatMap((run) => run.conversationIds))],
        tx,
      );
      await deps.slackThreadRepo.deleteWithoutRuns(
        [
          ...new Set(
            locked.flatMap((run) =>
              run.slackThreadId ? [run.slackThreadId] : [],
            ),
          ),
        ],
        threadsCreatedBefore,
        tx,
      );
      return { deleted, swept };
    });

  let deleted = 0;
  let batches = 0;
  for (let batch = 0; batch < maxBatches; batch++) {
    const candidates = await deps.pipelineRunRepo.listPrunable(
      endedBefore,
      batchSize,
      db,
    );
    if (candidates.length === 0) {
      break;
    }
    const result = await deleteBatch(candidates);
    await deleteRunStorage(result.swept, deps);
    if (result.deleted === 0) {
      break;
    }
    deleted += result.deleted;
    batches += 1;
  }

  if (deleted > 0) {
    deps.logger?.info(
      { deleted, batches, endedBefore },
      "Pruned ended pipeline runs",
    );
  }
  return { deleted, batches };
};

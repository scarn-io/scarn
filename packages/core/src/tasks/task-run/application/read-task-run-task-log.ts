import type { ObjectStore } from "@scarn/core/artifacts/object-store";
import type { UsageMeterRepo } from "@scarn/core/billing/usage-meter/application/usage-meter-repo";
import type { InMemoryDomainEventDispatcher } from "@scarn/core/lib/domain-events/in-memory-domain-event-dispatcher";
import {
  ResourceNotFoundError,
  UsageLimitExceededError,
} from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { OrgRepo } from "@scarn/core/organizations/organization/application/org-repo";
import { readTaskLogArchiveBytes } from "@scarn/core/tasks/task-log/application/get-task-log-archive";
import type { LogFeedStore } from "@scarn/core/tasks/task-log/application/log-feed-store";
import { readTaskLogs } from "@scarn/core/tasks/task-log/application/read-task-logs";
import {
  logLineSchema,
  type LogLineContract,
} from "@scarn/core/tasks/task-log/contracts/task-log-contracts";
import type { Logger } from "@scarn/observability/logging";
import {
  getTaskRunInputSchema,
  readTaskRunTaskLogInputSchema,
  type GetTaskRunInput,
  type ReadTaskRunTaskLogInput,
  type TaskRunTaskLogContract,
} from "../contracts/task-run-contracts";
import type { TaskRunEntity } from "../domain/task-run-entity";
import type { TaskRunRepo } from "./task-run-repo";
import { isTerminalTaskRunStatus } from "./task-run-status-helpers";
import {
  authorizeTaskRunTaskRead,
  type TaskRunTaskReadAccessDeps,
} from "./task-run-task-read-access";

const LIVE_PAGE_SIZE = 2_000;

export const TASK_LOG_ARCHIVE_UNAVAILABLE = "TASK_LOG_ARCHIVE_UNAVAILABLE";

type ReadTaskRunTaskLogDeps = TaskRunTaskReadAccessDeps & {
  taskRunRepo: TaskRunRepo;
  logFeedStore: LogFeedStore;
  objectStore: ObjectStore | null;
  orgRepo?: OrgRepo | undefined;
  usageMeterRepo?: UsageMeterRepo | undefined;
  domainEventDispatcher?: InMemoryDomainEventDispatcher | undefined;
  logger?: Logger | undefined;
};

const parseArchive = (bytes: Uint8Array): LogLineContract[] =>
  new TextDecoder()
    .decode(bytes)
    .split("\n")
    .flatMap((raw) => {
      if (raw.trim().length === 0) {
        return [];
      }
      try {
        const parsed = logLineSchema.safeParse(JSON.parse(raw));
        return parsed.success ? [parsed.data] : [];
      } catch {
        return [];
      }
    });

/**
 * A running Chat's read of one run's log lines (`scarn-get-task-transcript`),
 * under the same rule as `readTaskRunTask`: the durable archive once the run
 * is terminal (metered as a log read, as the UI's archive read is), the live
 * feed while it runs, or a terminal run's live feed while its archive isn't
 * written yet. A read over the org's quota or an archive that is gone comes
 * back as `unavailable`, so the agent's tool reports it instead of failing.
 */
export const readTaskRunTaskLog = async (
  taskRunIdInput: GetTaskRunInput,
  input: ReadTaskRunTaskLogInput,
  deps: ReadTaskRunTaskLogDeps,
): Promise<Result<TaskRunTaskLogContract, ResourceNotFoundError>> => {
  const taskRunId = getTaskRunInputSchema.parse(taskRunIdInput);
  const parsed = readTaskRunTaskLogInputSchema.parse(input);
  const access = await authorizeTaskRunTaskRead(taskRunId, parsed, deps);
  if (!access.ok) {
    return access;
  }
  const { task, userAuthz } = access.value;
  const target = (await deps.taskRunRepo.listByTaskId(task.id)).find(
    (run) => run.number === parsed.runNumber,
  );
  if (!target) {
    return Result.err(
      new ResourceNotFoundError(
        "Task run",
        `${task.id} #${String(parsed.runNumber)}`,
      ),
    );
  }
  const summary = {
    taskRunId: target.id,
    runNumber: target.number,
    status: target.status,
  };

  if (isTerminalTaskRunStatus(target.status)) {
    const archive = await readTaskLogArchiveBytes(target.id, {
      ...deps,
      userAuthz,
    });
    if (archive.ok) {
      return Result.ok({
        kind: "lines",
        ...summary,
        source: "archive",
        lines: parseArchive(archive.value),
      });
    }
    if (archive.error instanceof UsageLimitExceededError) {
      return Result.ok({
        kind: "unavailable",
        ...summary,
        unavailable: {
          code: archive.error.code,
          message:
            "The organization's log read quota for this month is used up, so this run's logs can't be read until it resets.",
        },
      });
    }
  }

  const live = await readLiveLines(target, { ...deps, userAuthz });
  if (live.length === 0 && isTerminalTaskRunStatus(target.status)) {
    return Result.ok({
      kind: "unavailable",
      ...summary,
      unavailable: {
        code: TASK_LOG_ARCHIVE_UNAVAILABLE,
        message:
          "This run's log archive doesn't exist: it wasn't kept, has expired, or hasn't been written yet.",
      },
    });
  }
  return Result.ok({ kind: "lines", ...summary, source: "live", lines: live });
};

const readLiveLines = async (
  run: TaskRunEntity,
  deps: Pick<ReadTaskRunTaskLogDeps, "taskRunRepo" | "logFeedStore"> & {
    userAuthz: Parameters<typeof readTaskLogs>[2]["userAuthz"];
  },
): Promise<LogLineContract[]> => {
  const lines: LogLineContract[] = [];
  let from = 0;
  for (;;) {
    const page = Result.unwrap(
      await readTaskLogs(run.id, { from, limit: LIVE_PAGE_SIZE }, deps),
    );
    lines.push(...page.lines);
    if (page.lines.length < LIVE_PAGE_SIZE || page.nextOffset <= from) {
      return lines;
    }
    from = page.nextOffset;
  }
};

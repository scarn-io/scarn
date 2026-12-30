import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { ConversationRepo } from "@scarn/core/conversations/conversation/application/conversation-repo";
import {
  messageAuthorName,
  type ConversationMessageEntity,
} from "@scarn/core/conversations/conversation/domain/conversation-message-entity";
import { repoConversationError } from "@scarn/core/conversations/conversation/domain/repo-conversation-state";
import type { ResourceNotFoundError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { UsernameReader } from "@scarn/core/organizations/organization/application/username-reader";
import type { TaskStatus } from "@scarn/core/tasks/task/contracts/task-status";
import {
  getTaskRunInputSchema,
  readTaskRunTaskInputSchema,
  type GetTaskRunInput,
  type ReadTaskRunTaskInput,
  type TaskRunTaskContract,
  type TaskRunTaskMessageContract,
} from "../contracts/task-run-contracts";
import type { TaskRunEntity } from "../domain/task-run-entity";
import type { TaskRunStatus } from "../contracts/task-run-terms";
import type { TaskRunRepo } from "./task-run-repo";
import {
  authorizeTaskRunTaskRead,
  type TaskRunTaskReadAccessDeps,
} from "./task-run-task-read-access";

const FAILED_RUN_STATUSES: ReadonlySet<TaskRunStatus> = new Set([
  "failed",
  "timeout",
  "abandoned",
]);

/**
 * The Task's status as reads show it: a `running` Task whose latest run's
 * lease or deadline lapsed reads `failed`, as `effectiveTaskStatusSql` does.
 */
const effectiveStatus = (
  status: TaskStatus,
  runs: readonly TaskRunEntity[],
): TaskStatus => {
  const latest = runs.at(-1);
  return status === "running" &&
    (latest?.status === "timeout" || latest?.status === "abandoned")
    ? "failed"
    : status;
};

/**
 * A running run's read of another Task in its project (`scarn-get-task`):
 * the Task's name, status, previous Task and work item, and each of its runs
 * with its outcome, safe error, work branch and conversation messages. Who
 * may read is `authorizeTaskRunTaskRead`'s rule; the claim token is the only
 * credential.
 */
export const readTaskRunTask = async (
  taskRunIdInput: GetTaskRunInput,
  input: ReadTaskRunTaskInput,
  deps: TaskRunTaskReadAccessDeps & {
    taskRunRepo: Pick<TaskRunRepo, "load" | "listByTaskId">;
    conversationRepo: Pick<ConversationRepo, "listMessages">;
    usernameReader: UsernameReader;
  },
): Promise<Result<TaskRunTaskContract, ResourceNotFoundError>> => {
  const taskRunId = getTaskRunInputSchema.parse(taskRunIdInput);
  const parsed = readTaskRunTaskInputSchema.parse(input);
  const access = await authorizeTaskRunTaskRead(taskRunId, parsed, deps);
  if (!access.ok) {
    return access;
  }
  const { task } = access.value;

  const [runs, messages] = await Promise.all([
    deps.taskRunRepo.listByTaskId(task.id),
    task.conversationId
      ? deps.conversationRepo.listMessages(task.conversationId)
      : Promise.resolve([]),
  ]);
  const toMessage = await messageMapper(messages, deps.usernameReader);
  const runIds = new Set<UuidV7>(runs.map((run) => run.id));
  const runOf = (message: ConversationMessageEntity) =>
    message.authorKind === "agent"
      ? message.taskRunId
      : message.deliveredToTaskRunId;

  return Result.ok({
    id: task.id,
    name: task.name,
    status: effectiveStatus(task.status, runs),
    previousTaskId: task.previousTaskId,
    workItemId: task.workItemId,
    runs: runs.map((run) => ({
      id: run.id,
      turn: run.turn,
      attempt: run.attempt,
      status: run.status,
      resultJson: run.resultJson,
      error: FAILED_RUN_STATUSES.has(run.status)
        ? repoConversationError(run)
        : null,
      workBranch: run.workBranch,
      startedAt: run.startedAt?.toISOString() ?? null,
      completedAt: run.completedAt?.toISOString() ?? null,
      messages: messages
        .filter((message) => runOf(message) === run.id)
        .map(toMessage),
    })),
    pendingMessages: messages
      .filter((message) => {
        const runId = runOf(message);
        return runId === null || !runIds.has(runId);
      })
      .map(toMessage),
  });
};

const messageMapper = async (
  messages: readonly ConversationMessageEntity[],
  usernameReader: UsernameReader,
) => {
  const usernames = await usernameReader.loadUsernamesByUserId(
    messages.flatMap((message) =>
      message.authorUserId ? [message.authorUserId] : [],
    ),
  );
  return (message: ConversationMessageEntity): TaskRunTaskMessageContract => ({
    authorKind: message.authorKind,
    author: messageAuthorName(message, usernames),
    kind: message.kind,
    quoteText: message.quoteText,
    body: message.body,
    createdAt: message.createdAt?.toISOString() ?? null,
  });
};

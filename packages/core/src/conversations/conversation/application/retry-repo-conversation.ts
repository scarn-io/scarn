import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import {
  retryTask,
  type RetryTaskDeps,
} from "@scarn/core/tasks/task/application/retry-task";
import type { TaskRepo } from "@scarn/core/tasks/task/application/task-repo";
import type { RetriedTaskContract } from "@scarn/core/tasks/task/contracts/task-contracts";
import {
  retryRepoConversationInputSchema,
  type RetryRepoConversationInput,
} from "../contracts/conversation-contracts";

/**
 * Retries the conversation's latest Task: `retryTask` (decision 6's Retry),
 * guarded by the latest run the caller saw (409 when stale, so two
 * concurrent retries make one run). 404 when the conversation has no Task.
 */
export const retryRepoConversation = async (
  input: RetryRepoConversationInput,
  deps: RetryTaskDeps & {
    taskRepo: Pick<TaskRepo, "listIdsByConversationId">;
  },
): Promise<Result<RetriedTaskContract, ResourceNotFoundError>> => {
  const { conversationId, expectedLatestRunId } =
    retryRepoConversationInputSchema.parse(input);
  const taskId = (
    await deps.taskRepo.listIdsByConversationId(
      parseUuidV7(conversationId),
      deps.dbExecutor,
    )
  ).at(-1);
  if (!taskId) {
    return Result.err(
      new ResourceNotFoundError("Conversation", conversationId),
    );
  }
  return await retryTask({ taskId, expectedLatestRunId }, deps);
};

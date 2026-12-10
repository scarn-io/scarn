import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { TaskRunStatus } from "@scarn/core/tasks/task-run/domain/task-run-entity";

/**
 * What the `slack.message` sender reads to render a reply, at send time.
 * Each lookup is null when what the reply is about is gone (the Task, the
 * agent message with its Conversation, the run).
 */
export type SlackReplyTask = {
  id: UuidV7;
  projectId: UuidV7;
  /** The named concurrency group the Task waits for; set only while it waits for a slot. */
  waiting: { group: string | null } | null;
};

export type SlackReplyAnswer = {
  body: string;
  taskId: UuidV7;
  projectId: UuidV7;
  /** The branch the run reported pushing, else null. */
  branch: string | null;
};

export type SlackReplyFailedRun = {
  taskId: UuidV7;
  projectId: UuidV7;
  status: TaskRunStatus;
  errorJson: AnyJsonValue | null;
};

export type SlackReplyReader = {
  task(taskId: string): Promise<SlackReplyTask | null>;
  answer(agentMessageId: string): Promise<SlackReplyAnswer | null>;
  failedRun(runId: string): Promise<SlackReplyFailedRun | null>;
};

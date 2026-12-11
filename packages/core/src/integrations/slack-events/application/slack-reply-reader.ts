import type { AnyJsonObject, AnyJsonValue } from "@scarn/core/common/contracts/json";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { PipelineRunStatus } from "@scarn/core/pipeline-executions/pipeline-run/domain/pipeline-run-entity";

/**
 * A pipeline run as the `slack.message` sender reads it at send time: for
 * the **View run** link, and for how it ended (`output.reply`, the error,
 * who cancelled it).
 */
export type SlackReplyRun = {
  id: UuidV7;
  projectId: UuidV7;
  status: PipelineRunStatus;
  output: AnyJsonObject | null;
  errorJson: AnyJsonValue | null;
  cancelledByUserId: UuidV7 | null;
  completedAt: Date | null;
};

export type SlackReplyReader = {
  /** The run, or null when it is gone. */
  run(runId: string): Promise<SlackReplyRun | null>;
};

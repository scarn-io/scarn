import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  CoreError,
  CoreValidationError,
  type ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import { holdsPipelineDraftCreate } from "@scarn/core/tasks/task/domain/grants";
import {
  requireTaskRunWorkItemAccess,
  type CodeStepWorkItemAccessDeps,
} from "@scarn/core/tasks/task-run/application/code-step-work-item-access";
import { getTaskRunInputSchema } from "@scarn/core/tasks/task-run/contracts/task-run-contracts";
import {
  saveTaskRunPipelineDraftsInputSchema,
  type SaveBuilderDraftsResult,
  type SaveTaskRunPipelineDraftsInput,
} from "../contracts/builder-bundle-contracts";
import { versionAuthorId } from "../domain/version-origin";
import { lockBuilderSession } from "./builder-session";
import {
  saveBuilderDraftsInTx,
  type SaveBuilderDraftsDeps,
} from "./save-builder-drafts";

/** The run's Task doesn't hold `pipelineDraft:create` on `project`. */
export const PIPELINE_DRAFT_GRANT_MISSING = "PIPELINE_DRAFT_GRANT_MISSING";

/** The run's Task has no conversation to be the builder session. */
export const PIPELINE_DRAFT_NO_CONVERSATION = "PIPELINE_DRAFT_NO_CONVERSATION";

export type SaveTaskRunPipelineDraftsDeps = SaveBuilderDraftsDeps &
  CodeStepWorkItemAccessDeps & {
    dbExecutor?: DbExecutor | undefined;
  };

/**
 * `POST /task-runs/:taskRunId/pipeline-drafts` (decision 13 of
 * `docs/plans/pipeline-builder.md`): a running Task's agent saves a builder
 * bundle as draft versions of its chat's builder session, the Task's
 * conversation, recorded as saved by the run. Needs a live claim, the Task's
 * `pipelineDraft:create` grant and the claiming user's `pipelines:write`
 * (ADR 0017 decision 4). Any chat whose config grants it may save, not only
 * a designer chat. A run with no conversation is refused with 422.
 */
export const saveTaskRunPipelineDrafts = async (
  taskRunIdInput: string,
  input: SaveTaskRunPipelineDraftsInput,
  { dbExecutor, ...deps }: SaveTaskRunPipelineDraftsDeps,
): Promise<Result<SaveBuilderDraftsResult, ResourceNotFoundError>> => {
  const taskRunId = getTaskRunInputSchema.parse(taskRunIdInput);
  const { claimToken, ...bundle } =
    saveTaskRunPipelineDraftsInputSchema.parse(input);
  const db = dbExecutor ?? getDb();
  return await db.transaction(async (tx) => {
    const access = await requireTaskRunWorkItemAccess(
      taskRunId,
      claimToken,
      "pipelines:write",
      deps,
      tx,
    );
    if (!access.ok) {
      return Result.err(access.error);
    }
    const { run, task, userAuthz } = access.value;
    if (!holdsPipelineDraftCreate(task.grants)) {
      throw new CoreError({
        code: PIPELINE_DRAFT_GRANT_MISSING,
        message: `This Task may not save pipeline drafts: it has no pipelineDraft:create grant on project`,
        status: 403,
      });
    }
    if (task.conversationId === null) {
      throw new CoreValidationError(
        `Task run ${run.id} isn't in a chat, so it has no builder session to save drafts under`,
        PIPELINE_DRAFT_NO_CONVERSATION,
      );
    }
    await lockBuilderSession(task.projectId, task.conversationId, deps, tx, {
      anyChat: true,
    });
    return Result.ok(
      await saveBuilderDraftsInTx(
        {
          projectId: task.projectId,
          sessionId: task.conversationId,
          savedByTaskRunId: run.id,
          createdByUserId: versionAuthorId(userAuthz.actorId),
        },
        bundle,
        deps,
        tx,
      ),
    );
  });
};

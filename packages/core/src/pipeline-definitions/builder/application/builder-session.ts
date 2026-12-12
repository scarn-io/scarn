import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import type { TaskRepo } from "@scarn/core/tasks/task/application/task-repo";
import type { TaskEntity } from "@scarn/core/tasks/task/domain/task-entity";
import type { StepDefinitionEntity } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";
import type { PipelineGraphVersionEntity } from "@scarn/core/pipeline-definitions/pipeline-graph/domain/pipeline-graph-version-entity";
import type { AutomationVersionEntity } from "@scarn/core/pipeline-definitions/automation/domain/automation-version-entity";
import type { BuilderDraftRepo } from "./builder-draft-repo";

export type BuilderSessionDeps = {
  taskRepo: Pick<TaskRepo, "lockByConversationId">;
};

const isBuilderSession = (
  task: TaskEntity | null,
  projectId: UuidV7,
  anyChat: boolean,
): boolean =>
  task !== null &&
  task.projectId === projectId &&
  (anyChat || task.chatConfig?.features.designer === true);

/**
 * Locks the builder session `sessionId`: a designer chat of the project
 * (its latest Task's chat config has `features.designer`). Holding its
 * latest Task serialises the session's draft saves and Save. Anything else,
 * or another project's chat, is not found.
 *
 * `anyChat` accepts any conversation of the project: a run saving drafts
 * under the `pipelineDraft:create` grant may be in any chat whose config
 * grants it, not only a designer chat.
 */
export const lockBuilderSession = async (
  projectId: UuidV7,
  sessionId: UuidV7,
  deps: BuilderSessionDeps,
  tx: DbExecutor,
  { anyChat = false }: { anyChat?: boolean } = {},
): Promise<void> => {
  const task = await deps.taskRepo.lockByConversationId(sessionId, tx);
  if (!isBuilderSession(task, projectId, anyChat)) {
    throw new ResourceNotFoundError("Builder session", sessionId);
  }
};

/** Checks `sessionId` is a designer chat of the project, as `lockBuilderSession` does, without locking it. */
export const requireBuilderSession = async (
  projectId: UuidV7,
  sessionId: UuidV7,
  deps: { taskRepo: Pick<TaskRepo, "findLatestByConversationId"> },
  dbExecutor?: DbExecutor,
): Promise<void> => {
  const task = await deps.taskRepo.findLatestByConversationId(
    sessionId,
    dbExecutor,
  );
  if (!isBuilderSession(task, projectId, false)) {
    throw new ResourceNotFoundError("Builder session", sessionId);
  }
};

/** A builder session's latest bundle, drafts and versions Save made active alike. */
export type BuilderSessionBundle = {
  /** The latest draft's id; null before the session's first draft. */
  draftId: UuidV7 | null;
  steps: StepDefinitionEntity[];
  pipeline: PipelineGraphVersionEntity | null;
  automation: AutomationVersionEntity | null;
};

/**
 * The session's latest bundle: the versions its latest draft holds, with
 * only the step versions the session saved (not active ones it reused).
 */
export const loadBuilderSessionBundle = async (
  sessionId: UuidV7,
  deps: {
    builderDraftRepo: Pick<
      BuilderDraftRepo,
      "findLatestDraft" | "loadDraftVersions"
    >;
  },
  tx: DbExecutor,
): Promise<BuilderSessionBundle> => {
  const draft = await deps.builderDraftRepo.findLatestDraft(sessionId, tx);
  if (!draft) {
    return { draftId: null, steps: [], pipeline: null, automation: null };
  }
  const { steps, pipeline, automation } =
    await deps.builderDraftRepo.loadDraftVersions(draft, tx);
  return {
    draftId: draft.id,
    steps: steps
      .filter((step) => step.builderSessionId === sessionId)
      .sort((a, b) => a.key.localeCompare(b.key)),
    pipeline,
    automation,
  };
};

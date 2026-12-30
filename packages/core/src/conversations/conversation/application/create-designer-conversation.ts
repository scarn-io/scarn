import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  CoreValidationError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import type { ProjectEntity } from "@scarn/core/projects/project/domain/project-entity";
import {
  chatTaskGrants,
  resolveChatConfig,
  toDesignerChatConfig,
} from "@scarn/core/conversations/chat-config/domain/chat-config";
import { type ChatConfig } from "@scarn/core/conversations/chat-config/contracts/chat-config";
import { validateChatConfig } from "@scarn/core/conversations/chat-config/application/validate-chat-config";
import { chatConcurrencyDeclarer } from "@scarn/core/conversations/chat-config/domain/chat-concurrency";
import { promptTaskSpec } from "@scarn/core/tasks/task/application/start-task-from-step-definition";
import { TaskEntity } from "@scarn/core/tasks/task/domain/task-entity";
import {
  defaultLibraryOptions,
  findLibraryEntry,
} from "@scarn/core/pipeline-definitions/library/domain/library-bundle";
import {
  prepareLibraryPick,
  saveLibraryPickInTx,
  type PreparedLibraryPick,
  type SaveLibraryPickDeps,
} from "@scarn/core/pipeline-definitions/builder/application/save-library-pick";
import { versionAuthorId } from "@scarn/core/pipeline-definitions/builder/domain/version-origin";
import { BuilderBundleConflictError } from "@scarn/core/pipeline-definitions/builder/domain/builder-bundle-conflict-error";
import {
  createDesignerConversationInputSchema,
  type CreateDesignerConversationInput,
  type CreatedRepoConversationContract,
} from "../contracts/conversation-contracts";
import { ConversationEntity } from "../domain/conversation-entity";
import { DESIGNER_CHAT_PROMPT } from "../domain/designer-chat-prompt";
import { REPO_ASK_PROMPT } from "../domain/repo-ask-prompt";
import {
  chatExecutionConfig,
  openChat,
  type ChatSource,
  type StartChatDeps,
} from "./start-chat";

export type CreateDesignerConversationDeps = StartChatDeps &
  SaveLibraryPickDeps;

/**
 * Opens a designer chat from a library entry with no turn: an `idle`
 * Conversation with no message, and a chat Task already `succeeded` with no
 * run, so the person's first message becomes its follow-up (`sendMessage`
 * rule 3). The entry's default build (its default options under its
 * default base key) is the session's first draft, every item with
 * `base: null` and origin `library:<ref>@<version>`, recorded as the
 * session's first library pick; when one of its keys clashes with the project's, the
 * session opens with no draft, and drafting the bundle reports the clash.
 * An entry the builder can't hold yet is refused with nothing stored.
 */
const openLibrarySession = async (
  {
    project,
    chatConfig,
    actorId,
    entryRef,
  }: {
    project: Pick<ProjectEntity, "id" | "chatDefaults">;
    chatConfig: ChatConfig;
    actorId: UuidV7;
    entryRef: string;
  },
  deps: CreateDesignerConversationDeps,
  tx: DbExecutor,
): Promise<
  Result<
    CreatedRepoConversationContract,
    ResourceNotFoundError | CoreValidationError
  >
> => {
  const entry = findLibraryEntry(entryRef);
  if (!entry) {
    return Result.err(new ResourceNotFoundError("Library entry", entryRef));
  }
  let pick: PreparedLibraryPick;
  try {
    pick = prepareLibraryPick(
      entry,
      defaultLibraryOptions(entry) as AnyJsonValue,
      undefined,
    );
  } catch (error) {
    if (
      error instanceof CoreValidationError &&
      error.code === "LIBRARY_ENTRY_NOT_OPENABLE"
    ) {
      return Result.err(error);
    }
    throw error;
  }
  await validateChatConfig(
    { projectId: project.id, config: chatConfig },
    deps,
    tx,
  );
  const now = deps.timeProvider.now();
  const conversation = await deps.conversationRepo.create(
    ConversationEntity.start({ projectId: project.id, workItemId: null, now }),
    tx,
  );
  const executionConfig = await deps.taskExecutionConfigRepo.findOrCreate(
    chatExecutionConfig(project.id, chatConfig),
    tx,
  );
  const { concurrencyGroup, ...instructions } = promptTaskSpec(
    chatConfig.instructions ?? REPO_ASK_PROMPT,
    executionConfig.id,
  );
  const memberships = await deps.taskGroup.groupsOf(
    { projectId: project.id, workItemId: null, pipelineRunId: null },
    {
      step: concurrencyGroup,
      schedule: null,
      chat: chatConcurrencyDeclarer(project.chatDefaults),
    },
    tx,
  );
  const task = await deps.taskRepo.create(
    TaskEntity.create({
      projectId: project.id,
      workItemId: null,
      conversationId: conversation.id,
      chatConfig,
      ...instructions,
      grants: chatTaskGrants(chatConfig),
      inputJson: null,
      executionTimeoutSeconds: chatConfig.timeoutSeconds,
      status: "succeeded",
      startedByUserId: actorId,
      createdAt: now,
    }),
    tx,
  );
  await deps.taskRepo.addMemberships(task, memberships, tx);
  try {
    await tx.transaction(
      async (savepoint) =>
        await saveLibraryPickInTx(
          {
            projectId: project.id,
            sessionId: conversation.id,
            savedByTaskRunId: null,
            createdByUserId: versionAuthorId(actorId),
          },
          pick,
          deps,
          savepoint,
        ),
    );
  } catch (error) {
    if (!(error instanceof BuilderBundleConflictError)) throw error;
  }
  return Result.ok({
    conversationId: conversation.id,
    taskId: task.id,
    taskRunId: null,
  });
};

/**
 * A person opens a designer chat in the builder (ADR 0029): a chat whose
 * config is the project's chat defaults with the built-in designer
 * instructions, read-only git, no work item grants and `features.designer`
 * on, so its Tasks hold `pipelineDraft:create` and save drafts under the
 * conversation's id: the conversation is the builder session. With a
 * description (`body`), as {@link startChat}: one transaction opens the
 * Conversation with it as its first message and starts its chat Task. With
 * an `entryRef`, no turn is queued: the library entry's default build is
 * the session's first draft (`openLibrarySession`), which Save can activate
 * before anyone writes. Needs `pipelines:write`, as saving its drafts will,
 * and `executions:write`, as any chat start does.
 */
export const createDesignerConversation = async (
  input: CreateDesignerConversationInput,
  source: ChatSource,
  deps: CreateDesignerConversationDeps,
): Promise<
  Result<
    CreatedRepoConversationContract,
    ResourceNotFoundError | CoreValidationError
  >
> => {
  const parsed = createDesignerConversationInputSchema.parse(input);
  const db = deps.dbExecutor ?? getDb();
  return await db.transaction(async (tx) => {
    const project = await deps.projectRepo.load(parsed.projectId, tx);
    if (!project) {
      return Result.err(new ResourceNotFoundError("Project", parsed.projectId));
    }
    source.userAuthz.requirePermissionOnProject(project, "pipelines:write");
    source.userAuthz.requirePermissionOnProject(project, "executions:write");
    const chatConfig = toDesignerChatConfig(
      resolveChatConfig({ project: project.chatDefaults }),
      DESIGNER_CHAT_PROMPT,
    );
    if ("entryRef" in parsed) {
      return await openLibrarySession(
        {
          project,
          chatConfig,
          actorId: source.userAuthz.actorId,
          entryRef: parsed.entryRef,
        },
        deps,
        tx,
      );
    }
    return Result.ok(
      await openChat(
        {
          project,
          chatConfig,
          actorId: source.userAuthz.actorId,
          starterMayWriteCode: false,
          body: parsed.body,
        },
        deps,
        tx,
      ),
    );
  });
};

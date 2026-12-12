import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { ProjectEntity } from "@scarn/core/projects/project/domain/project-entity";
import {
  chatTaskGrants,
  resolveChatConfig,
  toDesignerChatConfig,
  type ChatConfig,
} from "@scarn/core/conversations/chat-config/domain/chat-config";
import { validateChatConfig } from "@scarn/core/conversations/chat-config/application/validate-chat-config";
import { chatConcurrencyDeclarer } from "@scarn/core/conversations/chat-config/domain/chat-concurrency";
import { promptTaskSpec } from "@scarn/core/tasks/task/application/start-task-from-step-definition";
import { TaskEntity } from "@scarn/core/tasks/task/domain/task-entity";
import { STARTERS } from "@scarn/core/pipeline-definitions/starters/domain/starters";
import { starterToContract } from "@scarn/core/pipeline-definitions/starters/application/list-starters";
import {
  saveBuilderDraftsInTx,
  type SaveBuilderDraftsDeps,
} from "@scarn/core/pipeline-definitions/builder/application/save-builder-drafts";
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
  SaveBuilderDraftsDeps;

/**
 * Opens a designer chat from a starter with no turn: an `idle`
 * Conversation with no message, and a chat Task already `succeeded` with no
 * run, so the person's first message becomes its follow-up (`sendMessage`
 * rule 3). The starter's bundle is the session's first draft, every item
 * with `base: null`; when one of its keys clashes with the project's, the
 * session opens with no draft, and drafting the bundle reports the clash.
 */
const openStarterSession = async (
  {
    project,
    chatConfig,
    actorId,
    starterKey,
  }: {
    project: Pick<ProjectEntity, "id" | "chatDefaults">;
    chatConfig: ChatConfig;
    actorId: UuidV7;
    starterKey: string;
  },
  deps: CreateDesignerConversationDeps,
  tx: DbExecutor,
): Promise<Result<CreatedRepoConversationContract, ResourceNotFoundError>> => {
  const starter = STARTERS.find((each) => each.key === starterKey);
  if (!starter) {
    return Result.err(new ResourceNotFoundError("Starter", starterKey));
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
  const contract = starterToContract(starter);
  try {
    await tx.transaction(
      async (savepoint) =>
        await saveBuilderDraftsInTx(
          {
            projectId: project.id,
            sessionId: conversation.id,
            savedByTaskRunId: null,
          },
          {
            steps: contract.steps.map((step) => ({ ...step, base: null })),
            pipeline: { base: null, document: contract.pipeline },
            automation: contract.automation
              ? { base: null, document: contract.automation }
              : null,
          },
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
 * Conversation with it as its first message and starts its chat Task. With a `starterKey`, no turn is queued: the starter's bundle is the
 * session's first draft (`openStarterSession`), which Save can activate
 * before anyone writes. Needs `pipelines:write`, as saving its drafts will,
 * and `executions:write`, as any chat start does.
 */
export const createDesignerConversation = async (
  input: CreateDesignerConversationInput,
  source: ChatSource,
  deps: CreateDesignerConversationDeps,
): Promise<Result<CreatedRepoConversationContract, ResourceNotFoundError>> => {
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
    if ("starterKey" in parsed) {
      return await openStarterSession(
        {
          project,
          chatConfig,
          actorId: source.userAuthz.actorId,
          starterKey: parsed.starterKey,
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
          body: parsed.body,
        },
        deps,
        tx,
      ),
    );
  });
};

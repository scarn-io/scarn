import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import {
  InvariantViolationError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { ProjectRepo } from "@scarn/core/projects/project/application/project-repo";
import type { ProjectEntity } from "@scarn/core/projects/project/domain/project-entity";
import type { TaskExecutionConfigRepo } from "@scarn/core/tasks/task-execution-config/application/task-execution-config-repo";
import { TaskExecutionConfigEntity } from "@scarn/core/tasks/task-execution-config/domain/task-execution-config-entity";
import {
  applyEnvironmentSelection,
  type ApplyEnvironmentSelectionDeps,
} from "@scarn/core/tasks/task/application/apply-environment-selection";
import {
  promptTaskSpec,
  startTask,
  type StartTaskDeps,
} from "@scarn/core/tasks/task/application/start-task-from-step-definition";
import {
  validateChatConfig,
  type ValidateChatConfigDeps,
} from "@scarn/core/conversations/chat-config/application/validate-chat-config";
import { chatConcurrencyDeclarer } from "@scarn/core/conversations/chat-config/domain/chat-concurrency";
import { resolveProjectPermissionGrant } from "@scarn/core/projects/project/application/project-authorization";
import { withRepoWrite } from "@scarn/core/tasks/task/domain/grants";
import {
  chatStartsWithRepoWrite,
  chatTaskGrants,
  resolveChatConfig,
  type ChatConfig,
} from "@scarn/core/conversations/chat-config/domain/chat-config";
import {
  createRepoConversationInputSchema,
  type CreateRepoConversationInput,
  type CreatedRepoConversationContract,
} from "../contracts/conversation-contracts";
import { ConversationEntity } from "../domain/conversation-entity";
import { ConversationMessageEntity } from "../domain/conversation-message-entity";
import { REPO_ASK_PROMPT } from "../domain/repo-ask-prompt";
import type { ConversationRepo } from "./conversation-repo";

/**
 * Where a chat was started: a person in the web app (`web`). They need
 * `executions:write` on the project, start the Task and write the first
 * message.
 */
export type ChatSource = { kind: "web"; userAuthz: UserAuthorizationService };

export type StartChatDeps = StartTaskDeps &
  ApplyEnvironmentSelectionDeps &
  ValidateChatConfigDeps & {
    projectRepo: Pick<ProjectRepo, "load">;
    conversationRepo: Pick<ConversationRepo, "create" | "insertMessage">;
    taskExecutionConfigRepo: Pick<TaskExecutionConfigRepo, "findOrCreate">;
    dbExecutor?: DbExecutor | undefined;
  };

/**
 * The chat Task's execution config: git `readOnly` on the config's base
 * branch, with the config's `gitCredentials` (`"none"` by default, so
 * nothing the agent changes can be pushed).
 */
export const chatExecutionConfig = (projectId: UuidV7, config: ChatConfig) =>
  TaskExecutionConfigEntity.create({
    projectId,
    content: {
      environment: null,
      git: {
        mode: "readOnly",
        gitCredentials: config.git.gitCredentials,
        baseBranch: config.git.baseBranch,
      },
      mcp: null,
      healthChecks: null,
    },
  });

/**
 * A person asks about the project's repo: in one transaction, a
 * `queued` Conversation with their question as its first message, and
 * its chat Task (no work item; its grants are its config's
 * `chatTaskGrants`, all on `project`, plus the repo grant when
 * `chatStartsWithRepoWrite`: `gitCredentials: "auto"` and the starter holds
 * `code:write`; otherwise it starts read-only) with a queued `initial` run.
 * The Task is marked with the chat config resolved from the input's
 * `overrides` (environment and git for this chat only) and the project's
 * chat defaults (decision 10), checked again here
 * (decision 5; a 422 `CHAT_CONFIG_*` stores nothing). Its prompt is the
 * config's `instructions`, else the built-in repo-ask prompt (decision 4);
 * its execution config takes the config's git, and runs in the config's
 * environment as an override (decision 5). The question reaches the agent
 * from the conversation, never from the Task's prompt. The Task joins the
 * concurrency groups its config's source declares
 * (`chatConcurrencyDeclarer`; decision 7): a full group with room to wait
 * leaves it `waiting_for_concurrency_slot` with no run (`taskRunId` null),
 * and one with no room throws `ConcurrencyGroupFullError` (409) and the
 * transaction stores nothing. Each run times out after the config's
 * `timeoutSeconds` (decision 8). A start needs `executions:write`, which
 * also covers turning on git credentials in `overrides` (decision 11).
 * The repo is the project's `gitUrl`, which every
 * project has: a project row without a valid one fails to load (422
 * `INVALID_PROJECT_GIT_URL`). Wakes workers once the caller's notify scope
 * ends.
 */
export const startChat = async (
  input: CreateRepoConversationInput,
  source: ChatSource,
  deps: StartChatDeps,
): Promise<Result<CreatedRepoConversationContract, ResourceNotFoundError>> => {
  const parsed = createRepoConversationInputSchema.parse(input);
  const db = deps.dbExecutor ?? getDb();
  return await db.transaction(async (tx) => {
    const project = await deps.projectRepo.load(parsed.projectId, tx);
    if (!project) {
      return Result.err(new ResourceNotFoundError("Project", parsed.projectId));
    }
    source.userAuthz.requirePermissionOnProject(project, "executions:write");
    return Result.ok(
      await openChat(
        {
          project,
          chatConfig: resolveChatConfig({
            person: parsed.overrides ?? null,
            surface: null,
            project: project.chatDefaults,
          }),
          actorId: source.userAuthz.actorId,
          starterMayWriteCode:
            resolveProjectPermissionGrant(
              project,
              source.userAuthz.actorId,
              "code:write",
            ) !== null,
          body: parsed.body,
        },
        deps,
        tx,
      ),
    );
  });
};

export type OpenChatInput = {
  project: Pick<ProjectEntity, "id" | "chatDefaults">;
  chatConfig: ChatConfig;
  actorId: UuidV7;
  /** Whether the starter holds `code:write` (`chatStartsWithRepoWrite`). */
  starterMayWriteCode: boolean;
  body: string;
};

/**
 * Within `tx`, after the caller has loaded the project and checked the
 * actor's permissions: checks `chatConfig`, opens the Conversation with
 * the person's first message and starts its chat Task (see
 * {@link startChat}).
 */
export const openChat = async (
  { project, chatConfig, actorId, starterMayWriteCode, body }: OpenChatInput,
  deps: StartChatDeps,
  tx: DbExecutor,
): Promise<CreatedRepoConversationContract> => {
  await validateChatConfig(
    { projectId: project.id, config: chatConfig },
    deps,
    tx,
  );
  const chatConcurrency = chatConcurrencyDeclarer(project.chatDefaults);
  const now = deps.timeProvider.now();
  const conversation = await deps.conversationRepo.create(
    ConversationEntity.open({ projectId: project.id, now }),
    tx,
  );
  await deps.conversationRepo.insertMessage(
    ConversationMessageEntity.person({
      conversationId: conversation.id,
      authorUserId: actorId,
      body,
      createdAt: now,
    }),
    tx,
  );
  const baseConfig = await deps.taskExecutionConfigRepo.findOrCreate(
    chatExecutionConfig(project.id, chatConfig),
    tx,
  );
  const applied = Result.unwrap(
    await applyEnvironmentSelection(
      {
        projectId: project.id,
        baseConfig,
        stepKind: "agent",
        override: chatConfig.environment,
        extraConnectors: [],
      },
      deps,
      tx,
    ),
  );
  const { task, run } = Result.unwrap(
    await startTask(
      {
        ...promptTaskSpec(
          chatConfig.instructions ?? REPO_ASK_PROMPT,
          applied.taskExecutionConfigId,
        ),
        environmentSelection: applied.selection,
        grants: withRepoWrite(
          chatTaskGrants(chatConfig),
          chatStartsWithRepoWrite(chatConfig, starterMayWriteCode),
        ),
      },
      {
        projectId: project.id,
        workItemId: null,
        conversationId: conversation.id,
        chatConfig,
        chatConcurrency,
        inputJson: null,
        executionTimeoutSeconds: chatConfig.timeoutSeconds,
        startedByUserId: actorId,
      },
      deps,
      tx,
    ),
  );
  if (run === null && task.status !== "waiting_for_concurrency_slot") {
    throw new InvariantViolationError(
      `Chat Task ${task.id} started with no run`,
      "TASK_RUN_MISSING",
    );
  }
  return {
    conversationId: conversation.id,
    taskId: task.id,
    taskRunId: run?.id ?? null,
  };
};

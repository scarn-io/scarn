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
import {
  chatConcurrencyDeclarer,
  integrationChatConfigSource,
} from "@scarn/core/conversations/chat-config/domain/chat-concurrency";
import {
  resolveChatConfig,
  type ChatConfig,
  type ChatConfigLayer,
} from "@scarn/core/conversations/chat-config/domain/chat-config";
import {
  createRepoConversationInputSchema,
  type CreateRepoConversationInput,
  type CreatedRepoConversationContract,
} from "../contracts/conversation-contracts";
import { ConversationEntity } from "../domain/conversation-entity";
import {
  ConversationMessageEntity,
  type ConversationMessageExternalAuthor,
} from "../domain/conversation-message-entity";
import { REPO_ASK_PROMPT } from "../domain/repo-ask-prompt";
import type { ConversationRepo } from "./conversation-repo";

/**
 * Where a chat was started, and so who starts it and the surface layer of
 * its config (decision 10).
 *
 * - `web`: a person in the web app. Needs `executions:write` on the
 *   project; the person starts the Task and writes the first message. No
 *   surface layer.
 * - `integration`: a project integration (a mapped Slack channel) on behalf
 *   of someone outside Scarn. The caller has already decided the start is
 *   allowed (being in a mapped channel is the permission) and that
 *   `integrationId` belongs to the project. The Task has no starting user
 *   (decision 13) and `author` writes the first message (decision 14).
 */
export type ChatSource =
  | { kind: "web"; userAuthz: UserAuthorizationService }
  | {
      kind: "integration";
      integrationId: UuidV7;
      surface: ChatConfigLayer | null;
      author: ConversationMessageExternalAuthor;
    };

const surfaceLayerOf = (source: ChatSource): ChatConfigLayer | null => {
  switch (source.kind) {
    case "web":
      return null;
    case "integration":
      return source.surface;
  }
};

const starterOf = (source: ChatSource) => {
  switch (source.kind) {
    case "web":
      return {
        task: { startedByUserId: source.userAuthz.actorId },
        author: { authorUserId: source.userAuthz.actorId },
      };
    case "integration":
      return {
        task: {
          startedByUserId: null,
          startedByIntegrationId: source.integrationId,
        },
        author: { authorExternal: source.author },
      };
  }
};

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
const chatExecutionConfig = (projectId: UuidV7, config: ChatConfig) =>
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
 * its chat Task (no work item; its grants are the config's
 * `features.workItems`, all on `project`) with a queued `initial` run.
 * The Task is marked with the chat config resolved from the input's
 * `overrides` (environment and git for this chat only), `source`'s surface
 * layer and the project's chat defaults (decision 10), checked again here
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
 * `timeoutSeconds` (decision 8). A web start needs
 * `executions:write`, which also covers turning on git credentials in
 * `overrides` (decision 11); an integration start is authorized by its caller
 * (see `ChatSource`). The repo is the project's `gitUrl`, which every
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
    if (source.kind === "web") {
      source.userAuthz.requirePermissionOnProject(project, "executions:write");
    }
    const starter = starterOf(source);
    const chatConfig = resolveChatConfig({
      person: parsed.overrides ?? null,
      surface: surfaceLayerOf(source),
      project: project.chatDefaults,
    });
    await validateChatConfig(
      { projectId: project.id, config: chatConfig },
      deps,
      tx,
    );
    const chatConcurrency = chatConcurrencyDeclarer({
      surface:
        source.kind === "integration" && source.surface
          ? {
              source: integrationChatConfigSource(source.integrationId),
              layer: source.surface,
            }
          : null,
      project: project.chatDefaults,
    });
    const now = deps.timeProvider.now();
    const conversation = await deps.conversationRepo.create(
      ConversationEntity.open({ projectId: project.id, now }),
      tx,
    );
    await deps.conversationRepo.insertMessage(
      ConversationMessageEntity.person({
        conversationId: conversation.id,
        ...starter.author,
        body: parsed.body,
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
          grants: chatConfig.features.workItems,
        },
        {
          projectId: project.id,
          workItemId: null,
          conversationId: conversation.id,
          chatConfig,
          chatConcurrency,
          inputJson: null,
          executionTimeoutSeconds: chatConfig.timeoutSeconds,
          ...starter.task,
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
    return Result.ok({
      conversationId: conversation.id,
      taskId: task.id,
      taskRunId: run?.id ?? null,
    });
  });
};

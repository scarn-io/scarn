import {
  type CoreValidationError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import { Result } from "@scarn/core/lib/result";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { ProjectRepo } from "@scarn/core/projects/project/application/project-repo";
import { inlineConfigFieldsFromTaskExecutionConfig } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-contract-mapper";
import type { TaskExecutionConfigRepo } from "@scarn/core/tasks/task-execution-config/application/task-execution-config-repo";
import type { WorkItemRepo } from "@scarn/core/work-items/work-item/application/work-item-repo";
import { parseWorkItemId } from "@scarn/core/work-items/work-item/contracts/work-item-id";
import {
  getTaskRunInputSchema,
  getTaskRunWorkerContextInputSchema,
  type GetTaskRunInput,
  type GetTaskRunWorkerContextInput,
  type TaskRunWorkerContextContract,
} from "../contracts/task-run-contracts";
import type { ObjectStore } from "@scarn/core/artifacts/object-store";
import type { UsernameReader } from "@scarn/core/organizations/organization/application/username-reader";
import type { OrgRepo } from "@scarn/core/organizations/organization/application/org-repo";
import { resolveProjectOwnerUsernames } from "@scarn/core/projects/project/application/resolve-project-owner-usernames";
import type { ConversationRepo } from "@scarn/core/conversations/conversation/application/conversation-repo";
import { chatRunRepoConfig } from "@scarn/core/conversations/chat-config/domain/chat-config";
import { buildTurnGuidancePromptLines } from "./task-run-worker-context-turn-guidance";
import { loadFollowedSessionRunId } from "./task-run-worker-context-restore";
import { loadRunContinuation } from "./task-run-worker-context-continuation";
import {
  buildChatPromptLines,
  buildConversationPromptLines,
  type ConversationContinuation,
} from "./task-run-worker-context-conversation";
import {
  chatCheckoutBranch,
  type ChatRepoContext,
} from "./task-run-worker-context-repo-ask";
import {
  buildChatPromptText,
  CURRENT_EXECUTION_INFO_RELATIVE_PATH,
} from "./task-run-worker-context-chat-prompt";
import { assertClaimOwnership } from "./task-run-claim-helpers";
import {
  resolveRunEnvironment,
  runEnvironmentFitsRun,
  type RunEnvironmentWorkerDeps,
} from "./task-run-worker-context-environment";
import type { TaskRunHistoryReader } from "./task-run-history-reader";
import type { TaskRunRepo } from "./task-run-repo";
import type { TaskRepo } from "@scarn/core/tasks/task/application/task-repo";
import type { TaskRunStepKeyReader } from "./task-run-step-key-reader";
import { loadTaskFacts } from "./task-run-worker-context-task-facts";
import {
  projectAppCoversRepo,
  type AppCoverageDeps,
} from "./task-run-worker-context-app-coverage";
import { memoizedRunArtifacts } from "./task-run-worker-context-run-artifacts";
import { workerTaskInstructions } from "./task-run-worker-context-task-instructions";
import {
  loadDesignerCatalog,
  type DesignerCatalog,
  type DesignerCatalogDeps,
} from "./task-run-worker-context-designer-catalog";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import type { GrantRequestRepo } from "@scarn/core/tasks/grant-request/application/grant-request-repo";
import { holdsRepoWrite } from "@scarn/core/tasks/task/domain/grants";
import { type Grant } from "@scarn/core/tasks/task/contracts/grants";
import {
  buildGrantsAddedPromptLines,
  buildRequestAccessPromptLines,
  loadGrantRequestDecisions,
} from "./task-run-worker-context-grant-requests";
import {
  buildSteeringPromptLines,
  loadStepSteering,
  type StepSteering,
} from "./task-run-worker-context-steering";
import {
  buildFilesPromptLines,
  STEP_FINDINGS_PROMPT_LINES,
  TASK_READ_PROMPT_LINE,
  workItemPromptLine,
} from "./task-run-worker-context-tool-lines";

const STEP_INSTRUCTIONS_PLACEHOLDER = "__SCARN_STEP_INSTRUCTIONS__";

function buildPromptText(input: {
  prompt: string;
  projectId: string;
  taskRunId: string;
  workItemId: string | null;
  stepKey: string | null;
  inputJson: unknown;
  steering: StepSteering;
  continuation: ConversationContinuation | null;
  /** Turn 1 of a follow-up: `continuation` is the conversation and its new messages. */
  followUp: boolean;
  chat: ChatRepoContext | null;
  /** A designer chat's project catalog, for a fresh session's context. */
  designerCatalog: DesignerCatalog | null;
  baseWorkBranch: string | null;
  stepBaseBranch: string | null;
  turnsRemaining: number | null;
  isConversationStep: boolean;
  grantsAdded: string[];
  grantRequests: boolean;
  grants: readonly Grant[];
}): string {
  if (input.chat && input.continuation) {
    return buildChatPromptText({
      ...input,
      chat: input.chat,
      continuation: input.continuation,
    });
  }
  return [
    `You are executing a Scarn step for project ${input.projectId}.`,
    `Task run id: ${input.taskRunId}`,
    ...(input.workItemId === null ? [] : [`Work item id: ${input.workItemId}`]),
    ...(input.stepKey ? [`Step key: ${input.stepKey}`] : []),
    "",
    "Step instructions:",
    input.prompt,
    "",
    ...buildSteeringPromptLines({
      steering: input.steering,
      baseWorkBranch: input.baseWorkBranch,
      stepBaseBranch: input.stepBaseBranch,
    }),
    ...(input.followUp && input.continuation
      ? buildChatPromptLines(input.continuation)
      : buildConversationPromptLines(input.continuation)),
    ...buildGrantsAddedPromptLines(input.grantsAdded),
    ...(input.workItemId === null
      ? []
      : [workItemPromptLine(input.workItemId)]),
    ...buildFilesPromptLines(input.grants),
    ...buildRequestAccessPromptLines(input.grantRequests),
    TASK_READ_PROMPT_LINE,
    "",
    "Step input JSON:",
    "```json",
    JSON.stringify(input.inputJson ?? null, null, 2),
    "```",
    "",
    `Current execution metadata file: \`${CURRENT_EXECUTION_INFO_RELATIVE_PATH}\``,
    ...(input.isConversationStep
      ? [
          input.workItemId === null
            ? "It contains the current task run id."
            : "It contains the current task run id and work item id.",
        ]
      : STEP_FINDINGS_PROMPT_LINES),
    ...buildTurnGuidancePromptLines({
      turnsRemaining: input.turnsRemaining,
      isConversationStep: input.isConversationStep,
    }),
  ].join("\n");
}

export const getTaskRunWorkerContext = async (
  taskIdInput: GetTaskRunInput,
  input: GetTaskRunWorkerContextInput,
  {
    userAuthz,
    projectRepo,
    taskRepo,
    taskRunRepo,
    taskExecutionConfigRepo,
    environmentRepo,
    workItemRepo,
    stepDefinitionRepo,
    taskRunStepKeyReader,
    taskRunHistoryReader,
    timeProvider,
    objectStore,
    conversationRepo,
    usernameReader,
    orgRepo,
    grantRequestRepo,
    machineRepo,
    ...catalogDeps
  }: DesignerCatalogDeps &
    AppCoverageDeps &
    RunEnvironmentWorkerDeps & {
      userAuthz: UserAuthorizationService;
      projectRepo: ProjectRepo;
      taskRepo: Pick<TaskRepo, "loadRunFacts" | "listLiveByConversationId">;
      taskRunRepo: TaskRunRepo;
      taskExecutionConfigRepo: TaskExecutionConfigRepo;
      workItemRepo: WorkItemRepo;
      stepDefinitionRepo: Pick<StepDefinitionRepo, "load">;
      taskRunStepKeyReader: TaskRunStepKeyReader;
      taskRunHistoryReader: TaskRunHistoryReader;
      timeProvider: TimeProvider;
      objectStore?: ObjectStore | null | undefined;
      conversationRepo: ConversationRepo;
      usernameReader: UsernameReader;
      orgRepo: OrgRepo;
      grantRequestRepo: Pick<GrantRequestRepo, "listByTaskId">;
    },
): Promise<
  Result<
    TaskRunWorkerContextContract,
    ResourceNotFoundError | CoreValidationError
  >
> => {
  const taskRunId = getTaskRunInputSchema.parse(taskIdInput);
  const parsedInput = getTaskRunWorkerContextInputSchema.parse(input);
  const task = await taskRunRepo.load(taskRunId);

  if (!task) {
    return Result.err(new ResourceNotFoundError("Task", taskRunId));
  }

  const project = await projectRepo.load(task.projectId);
  if (!project) {
    return Result.err(new ResourceNotFoundError("Project", task.projectId));
  }
  userAuthz.requirePermissionOnProject(project, "executions:write");
  const now = timeProvider.now();
  assertClaimOwnership(task, parsedInput.claimToken, now);
  const { workItemId } = task;

  const history = await taskRunHistoryReader.loadHistory(task.id, now);

  const loadRunArtifacts = memoizedRunArtifacts(taskRunRepo);

  const [pipelineStepKey, taskExecutionConfig, workItem, facts, appCovered] =
    await Promise.all([
      taskRunStepKeyReader.loadStepKey(task.id),
      task.taskExecutionConfigId
        ? taskExecutionConfigRepo.load(task.taskExecutionConfigId)
        : Promise.resolve(null),
      task.name || workItemId === null
        ? Promise.resolve(null)
        : workItemRepo.load(parseWorkItemId(workItemId)),
      loadTaskFacts(task, { taskRepo, stepDefinitionRepo }),
      projectAppCoversRepo(project, catalogDeps),
    ]);
  const {
    turnsRemaining,
    grants,
    grantRequests,
    chatConversationId,
    conversationId,
    followedTaskId,
    declaredErrors,
    stepDefinitionKey,
  } = facts;
  const steering = await loadStepSteering({
    history,
    run: task,
    steered: pipelineStepKey !== null && followedTaskId !== null,
    loadRunArtifacts,
  });
  const opensKeyedTurn =
    task.turn === 1 && chatConversationId === null && conversationId !== null;
  const followUpConversationId =
    followedTaskId !== null || opensKeyedTurn ? conversationId : null;
  const continuedRunId =
    (task.kind === "agent"
      ? await loadFollowedSessionRunId(followedTaskId, taskRunRepo)
      : null) ??
    steering.previousRun?.taskRunId ??
    null;
  const grantDecisions = await loadGrantRequestDecisions(task, continuedRunId, {
    grantRequestRepo,
    usernameReader,
  });
  const stepKey = pipelineStepKey ?? stepDefinitionKey;
  const conversationDeps = {
    conversationRepo,
    taskRepo,
    usernameReader,
    timeProvider,
  };
  const isChat = chatConversationId !== null;
  const inline = inlineConfigFieldsFromTaskExecutionConfig(taskExecutionConfig);
  const stepBaseBranch = inline.repo.baseBranch;
  const baseWorkBranch = isChat
    ? chatCheckoutBranch(task.baseBranch, stepBaseBranch)
    : (steering.continuedBranch?.workBranch ??
      (stepBaseBranch === null ? task.baseBranch : null));
  const chat: ChatRepoContext | null = isChat
    ? {
        taskRunId: task.id,
        gitUrl: project.gitUrl,
        baseBranch: baseWorkBranch,
        configuredBaseBranch: stepBaseBranch,
        baseCommit: task.baseCommit,
        grants,
        grantRequests,
        designer: facts.designer,
      }
    : null;
  const designerCatalog = chat?.designer
    ? await loadDesignerCatalog(task.projectId, {
        ...catalogDeps,
        stepDefinitionRepo,
        taskExecutionConfigRepo,
      })
    : null;
  const { continuation, restoreSession } = await loadRunContinuation({
    task,
    steering,
    chat,
    chatConversationId,
    followUpConversationId,
    continuedRunId,
    latestGrantDecision: grantDecisions.latest,
    loadRunArtifacts,
    objectStore,
    deps: conversationDeps,
  });

  if (task.taskExecutionConfigId && !taskExecutionConfig) {
    return Result.err(
      new ResourceNotFoundError(
        "Task execution config",
        task.taskExecutionConfigId,
      ),
    );
  }

  const ownerUsername = (
    await resolveProjectOwnerUsernames([project], { orgRepo, usernameReader })
  ).get(project.id);
  const title = task.name ?? workItem?.title ?? null;
  const displayName = title ?? task.id;
  const environment = await resolveRunEnvironment(task, inline.environment, {
    environmentRepo,
    taskRunRepo,
  });
  const misfit = await runEnvironmentFitsRun(
    task,
    environment,
    taskExecutionConfig,
    { machineRepo },
  );
  if (misfit !== null) return Result.err(misfit);

  const runtimeConfigContract = {
    relativePath: ".scarn/scarn.jsonc",
    present: false,
    commands: [],
    services: [],
  };

  return Result.ok({
    projectId: task.projectId,
    projectPath: ownerUsername ? `${ownerUsername}/${project.slug}` : null,
    gitUrl: project.gitUrl,
    baseWorkBranch,
    projectOpencodeConfig: runtimeConfigContract,
    task: {
      id: task.id,
      status: task.status,
      kind: task.kind,
      key: stepKey ?? task.id,
      name: displayName,
      inputJson: task.inputJson,
      executionTimeoutSeconds: task.executionTimeoutSeconds,
      ...workerTaskInstructions(task),
      resultSchemaJson: task.resultSchemaJson,
      declaredErrors,
      turnsRemaining,
      grantRequests,
      workItemId,
      conversationId: chatConversationId,
      savesSession:
        task.kind === "agent" &&
        (conversationId !== null || task.resultSchemaJson === null),
      grants,
    },
    repo: { write: holdsRepoWrite(grants), appCovered },
    runtime: {
      environment,
      repo: isChat ? chatRunRepoConfig(inline.repo, grants) : inline.repo,
      healthChecksJson: inline.healthChecksJson,
      opencodeMcpJson: inline.opencodeMcpJson,
    },
    agentPrompt: {
      sessionTitle: title ? `${title} (${task.id})` : task.id,
      promptText: buildPromptText({
        prompt: STEP_INSTRUCTIONS_PLACEHOLDER,
        projectId: task.projectId,
        taskRunId: task.id,
        workItemId,
        stepKey,
        inputJson: task.inputJson,
        steering,
        continuation,
        followUp: followUpConversationId !== null,
        chat,
        designerCatalog,
        baseWorkBranch,
        stepBaseBranch,
        turnsRemaining,
        isConversationStep: task.resultSchemaJson === null,
        grantsAdded: grantDecisions.decided,
        grantRequests,
        grants,
      }),
      instructionsPlaceholder: STEP_INSTRUCTIONS_PLACEHOLDER,
    },
    previousRun: isChat ? null : steering.previousRun,
    baseCommit: task.baseCommit,
    restoreSession,
  });
};

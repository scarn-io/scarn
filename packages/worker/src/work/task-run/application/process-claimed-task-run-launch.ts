/**
 * Worker-context fetching and runtime-environment launch, used by
 * `process-claimed-task-run.ts`. Split out purely to keep that module
 * under the repo's per-file line limit.
 */
import { parseUuidV7, type UuidV7 } from "../../../common/contracts/uuid-v7";
import { resolveBaseWorkBranch } from "./process-claimed-task-run-helpers";
import type { McpEnvRef, ResolvedStepEnv } from "./resolve-step-env";
import type {
  ProcessProjectWorkDeps,
  RepoContextLaunchInput,
  TaskRunWorkerClaim,
  TaskRunWorkerClient,
  LaunchedRuntimeOrchestrator,
} from "../contracts/process-project-work-types";
import type { RegisterManagedLaunch } from "../contracts/managed-launch-types";
import type { TaskRunWorkerContextContract } from "../contracts/task-run-contracts";
import type { WorkReporter } from "../contracts/work-reporter";
import type { PreviousRunFilesInput } from "./write-previous-run-files";
import { logWorkWarn } from "./work-logger";

export async function fetchWorkerContext(
  client: TaskRunWorkerClient,
  claim: TaskRunWorkerClaim,
) {
  return await client.getTaskRunWorkerContext({
    taskRunId: claim.task.id,
    claimToken: claim.claimToken,
  });
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The Scarn base URL as the agent sees it. A devcontainer's loopback is its
 * own, so a loopback API is reached over the Docker host-gateway alias the
 * launch adds; a host run uses the URL as it is.
 */
export function agentReachableBaseUrl(
  baseUrl: string,
  runtimeKind: "host" | "devcontainer" | "managed" | null,
): string {
  if (runtimeKind === "host") return baseUrl;
  const url = new URL(baseUrl);
  if (!LOOPBACK_HOSTS.has(url.hostname)) return baseUrl;
  url.hostname = "host.docker.internal";
  return url.toString().replace(/\/+$/, "");
}

export async function launchRuntimeEnvironment(
  deps: ProcessProjectWorkDeps,
  input: {
    /** See `LaunchedRuntimeOrchestrator.launch`'s field of the same name. */
    startAgent: boolean;
    /** The run's claim token; the agent's live work item reads carry it. */
    claimToken: string;
    /** See `LaunchedRuntimeOrchestrator.launch`'s field of the same name. */
    onSecretValues?: ((values: readonly string[]) => void) | undefined;
    /** Called once the run's managed launch is registered, before OpenCode starts. */
    onManagedLaunchRegistered?: (() => void) | undefined;
    localRuntimeSessionId: UuidV7;
    workerContext: Awaited<ReturnType<typeof fetchWorkerContext>>;
    requestedByUserId: UuidV7;
    reporter: WorkReporter;
    taskRunId: string;
    /** See `LaunchedRuntimeOrchestrator.launch`'s field of the same name. */
    localEnvVars?: Readonly<Record<string, string>> | undefined;
    onDevcontainerLogLine?:
      ((line: string, level: "info" | "warn" | "error") => void) | undefined;
    /** See `LaunchedRuntimeOrchestrator.launch`'s field of the same name. */
    onAgentLogReady?:
      | ((log: {
          logDirectory: string;
          hostLogPath: string;
          secretValues: readonly string[];
        }) => void)
      | undefined;
    /** See `LaunchedRuntimeOrchestrator.launch`'s field of the same name. */
    fakeAiProviderOverride?: { baseUrl: string } | undefined;
    /** See `LaunchedRuntimeOrchestrator.launch`'s field of the same name. */
    stepEnv?: Readonly<Record<string, string>> | undefined;
    /** See `LaunchedRuntimeOrchestrator.launch`'s field of the same name. */
    setupEnv?: Readonly<Record<string, string>> | undefined;
    /** See `LaunchedRuntimeOrchestrator.launch`'s field of the same name. */
    resolveMcpEnv?:
      ((refs: readonly McpEnvRef[]) => ResolvedStepEnv) | undefined;
    resolveEnvironmentEnv?: Parameters<
      LaunchedRuntimeOrchestrator["launch"]
    >[0]["resolveEnvironmentEnv"];
    /** See `LaunchedRuntimeOrchestrator.launch`'s field of the same name. */
    preserveRuntimeOnFailure?: boolean | undefined;
  },
) {
  const repoContext = buildRepoContextLaunchInput(deps.workerClient, input);
  return await deps.runtimeEnvironmentOrchestrator.launch({
    environment: input.workerContext.runtime.environment,
    taskKind: input.workerContext.task.kind,
    resolveEnvironmentEnv: input.resolveEnvironmentEnv,
    resolveCurrentExecutionInfo: (environment) => ({
      taskRunId: input.workerContext.task.id,
      resultSchemaJson: input.workerContext.task.resultSchemaJson,
      turnsRemaining: input.workerContext.task.turnsRemaining ?? null,
      grantRequests: input.workerContext.task.grantRequests ?? false,
      workItemId: input.workerContext.task.workItemId,
      grants: input.workerContext.task.grants,
      api: deps.workerClient.apiBaseUrl
        ? {
            baseUrl: agentReachableBaseUrl(
              deps.workerClient.apiBaseUrl,
              environment.runtime.kind,
            ),
            claimToken: input.claimToken,
          }
        : undefined,
      workItemLinks:
        deps.workerClient.apiBaseUrl && input.workerContext.projectPath
          ? {
              appBaseUrl: deps.workerClient.apiBaseUrl,
              projectPath: input.workerContext.projectPath,
            }
          : undefined,
      conversationId: input.workerContext.task.conversationId ?? null,
    }),
    startAgent: input.startAgent,
    sessionId: input.localRuntimeSessionId,
    projectId: parseUuidV7(input.workerContext.projectId),
    requestedByUserId: input.requestedByUserId,
    gitUrl: input.workerContext.gitUrl,
    claimToken: input.claimToken,
    onSecretValues: input.onSecretValues,
    registerManagedLaunch: buildRegisterManagedLaunch(deps.workerClient, input),
    baseWorkBranch: repoContext
      ? null
      : resolveBaseWorkBranch(input.workerContext.baseWorkBranch),
    localEnvVars: input.localEnvVars,
    repoContext,
    stepKey: input.workerContext.task.key,
    opencodeMcpJson: input.workerContext.runtime.opencodeMcpJson,
    extraConnectors: input.workerContext.runtime.extraConnectors,
    // The step prompt is delivered solely as the user message via promptAsync
    // below. We deliberately do NOT also set it as the build agent's system
    // prompt: doing so duplicated the entire prompt in every request (system +
    // user). On the OpenAI ChatGPT/OAuth path (store:false + encrypted
    // reasoning), that whole payload is re-uploaded on every turn and retry,
    // which inflates requests enough to trip mid-stream `server_error`s that
    // never occur for the smaller, single-message prompts used directly on a
    // workstation. Leaving this unset keeps opencode's default build agent
    // system prompt, matching local usage.
    currentExecutionInfo: {
      taskRunId: input.workerContext.task.id,
      resultSchemaJson: input.workerContext.task.resultSchemaJson,
      turnsRemaining: input.workerContext.task.turnsRemaining ?? null,
      grantRequests: input.workerContext.task.grantRequests ?? false,
      workItemId: input.workerContext.task.workItemId,
      grants: input.workerContext.task.grants,
      api: deps.workerClient.apiBaseUrl
        ? {
            baseUrl: agentReachableBaseUrl(
              deps.workerClient.apiBaseUrl,
              "host",
            ),
            claimToken: input.claimToken,
          }
        : undefined,
      workItemLinks:
        deps.workerClient.apiBaseUrl && input.workerContext.projectPath
          ? {
              appBaseUrl: deps.workerClient.apiBaseUrl,
              projectPath: input.workerContext.projectPath,
            }
          : undefined,
      conversationId: input.workerContext.task.conversationId ?? null,
    },
    reporter: input.reporter,
    taskRunId: input.taskRunId,
    onDevcontainerLogLine: input.onDevcontainerLogLine,
    onAgentLogReady: input.onAgentLogReady,
    fakeAiProviderOverride: input.fakeAiProviderOverride,
    stepEnv: input.stepEnv,
    setupEnv: input.setupEnv,
    ...(input.resolveMcpEnv ? { resolveMcpEnv: input.resolveMcpEnv } : {}),
    preserveRuntimeOnFailure: input.preserveRuntimeOnFailure,
    repo: input.workerContext.runtime.repo,
    stepInputJson: input.workerContext.task.inputJson,
    loadCommitWorkItem: buildLoadCommitWorkItem(deps, input),
    previousRun: buildPreviousRunFilesInput(
      deps.workerClient,
      input.workerContext,
    ),
    logger: deps.logger,
  });
}

/**
 * Registers the run's managed launch with its claim token and the launch's
 * resolved MCP server URLs, which the server checks against the project's
 * connections, rewrites each relay URL to the host OpenCode reaches from the
 * runtime (see {@link agentReachableBaseUrl}), then reports the registration
 * so the caller can arm the control-loss watchdog.
 */
function buildRegisterManagedLaunch(
  client: TaskRunWorkerClient,
  input: {
    claimToken: string;
    taskRunId: string;
    onManagedLaunchRegistered?: (() => void) | undefined;
  },
): RegisterManagedLaunch | undefined {
  const register = client.registerTaskRunManagedLaunch;
  if (!register) return undefined;
  return async ({ runtimeKind, entries: entryUrls, remotesWithoutAuth }) => {
    const entries = await register({
      taskRunId: parseUuidV7(input.taskRunId),
      claimToken: input.claimToken,
      entries: entryUrls,
      remotesWithoutAuth,
    });
    input.onManagedLaunchRegistered?.();
    return Object.fromEntries(
      Object.entries(entries).map(([key, entry]) => [
        key,
        {
          relayUrl: agentReachableBaseUrl(entry.relayUrl, runtimeKind),
          capability: entry.capability,
        },
      ]),
    );
  };
}

/**
 * A chat run's commit pin: the stored commit, or (on its first run) a
 * reporter that pins a resolved commit through the claim-authenticated
 * endpoint and hands back the stored value. Undefined for non-chat runs.
 */
function buildRepoContextLaunchInput(
  client: TaskRunWorkerClient,
  input: {
    claimToken: string;
    workerContext: TaskRunWorkerContextContract;
  },
): RepoContextLaunchInput | undefined {
  const { task, baseCommit } = input.workerContext;
  if (!task.conversationId) return undefined;
  return {
    baseCommit: baseCommit ?? null,
    pinBaseCommit: async (pin) => {
      const stored = await client.reportTaskRunBaseCommit({
        taskRunId: parseUuidV7(task.id),
        claimToken: input.claimToken,
        baseCommit: pin.baseCommit,
        baseBranch: pin.baseBranch,
      });
      return stored.baseCommit;
    },
  };
}

/**
 * The live read behind a commit message's `{{workItem.…}}` tokens. A failed
 * read is logged and yields null, so the tokens render empty rather than
 * failing a step whose work is done.
 */
function buildLoadCommitWorkItem(
  deps: ProcessProjectWorkDeps,
  input: {
    claimToken: string;
    workerContext: TaskRunWorkerContextContract;
  },
): (() => Promise<{ title: string; platformKey: string } | null>) | undefined {
  const client = deps.workerClient;
  const { task } = input.workerContext;
  const { workItemId } = task;
  if (!client.readTaskRunWorkItem || !workItemId) return undefined;
  return async () => {
    try {
      const item = await client.readTaskRunWorkItem?.({
        taskRunId: task.id,
        claimToken: input.claimToken,
        workItemId,
      });
      return item ? { title: item.title, platformKey: item.platformKey } : null;
    } catch (error) {
      logWorkWarn(
        "runtime",
        "Reading the work item for the commit message failed",
        {
          taskRunId: task.id,
          error: error instanceof Error ? error.message : String(error),
        },
      );
      return null;
    }
  };
}

function buildPreviousRunFilesInput(
  client: TaskRunWorkerClient,
  workerContext: TaskRunWorkerContextContract,
): PreviousRunFilesInput | undefined {
  const run = workerContext.previousRun;
  if (!run) return undefined;
  return {
    run,
    stepKey: workerContext.task.key,
    loadLogLines: async () => {
      if (!client.loadTaskLogLines) {
        return { unavailable: "this worker client cannot read task logs." };
      }
      return await client.loadTaskLogLines({ taskRunId: run.taskRunId });
    },
  };
}

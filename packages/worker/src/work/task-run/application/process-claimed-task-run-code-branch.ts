/**
 * The `kind === "code"` branch of `startProcessClaimedTaskRun`: runs the
 * step's entrypoint as a plain function in the devcontainer (the project's, or
 * for a managed runtime the worker-supplied one). No agent exists
 * for such a step, so there is no agent session to attach or report.
 *
 * A step that declares MCP servers or holds a `project` work-item or store
 * grant gets a step bridge session for the run (ADR 0016, ADR 0018, ADR 0036): its URL and token reach only the runner's env and the log
 * masker, and the session stops when the step ends or the run aborts. The
 * caller opens it with {@link openCodeStepMcpBridge} before the launch gates,
 * so the step's health checks warm the pool `fn` then calls through, hands it
 * to {@link runCodeStepBranch} and stops it once the step ends.
 */
import { resolveManagedRuntime } from "../../../runtime/runtime-service/domain/managed-runtimes";
import {
  mcpBridgeStepEnv,
  openMcpBridgeSession,
  type McpBridgeSession,
} from "../../../runtime/mcp-bridge/infra";
import { collectStepArtifactsOnFailure } from "./collect-step-artifacts-on-failure";
import {
  hasFilesGrant,
  hasProjectWorkItemGrant,
  hasStoreGrant,
} from "./code-step-work-item-grants";
import {
  executeCodeStep,
  type OnCodeStepOutputLine,
} from "./execute-code-step";
import type { McpToolCallPlacement } from "./mcp-tool-caller";
import type { RunHandle } from "./run-registry";
import type {
  ProcessProjectWorkDeps,
  ProjectWorkLogger,
  LaunchedRuntime,
  TaskRunWorkerContext,
  WorkReporter,
  StartedClaimedTask,
} from "../contracts/process-project-work-types";

/**
 * Opens the run's step bridge session when the code step declares MCP
 * servers (`environment.mcpCalls`, set only for a code step) or holds a
 * `project` work-item grant (ADR 0018), a store grant (ADR 0036) or a
 * files grant (ADR 0037), registering its token with the log masker; `null`
 * otherwise. Its `/work-items/*`, `/store/*` and `/files/*` routes send the
 * step's calls to the API
 * with `claimToken`, which stays on the worker. The caller must
 * stop the session on every path.
 */
export async function openCodeStepMcpBridge(input: {
  deps: ProcessProjectWorkDeps;
  logger: ProjectWorkLogger;
  workerContext: TaskRunWorkerContext;
  environment: LaunchedRuntime;
  claimToken: string;
  registerSecretValues: (values: readonly string[]) => void;
  run?: RunHandle | undefined;
}): Promise<McpBridgeSession | null> {
  const { environment, workerContext } = input;
  const mcpCalls = environment.mcpCalls;
  const codeStep = workerContext.task.kind === "code";
  const workItemGrants =
    codeStep && hasProjectWorkItemGrant(workerContext.task.grants);
  const storeGrants = codeStep && hasStoreGrant(workerContext.task.grants);
  const filesGrants = codeStep && hasFilesGrant(workerContext.task.grants);
  if (!mcpCalls && !workItemGrants && !storeGrants && !filesGrants) {
    return null;
  }
  const workItemsApi = input.deps.workerClient.workItems;
  const storeApi = input.deps.workerClient.store;
  const filesApi = input.deps.workerClient.files;
  const bridge = await (
    input.deps.openMcpBridgeSession ?? openMcpBridgeSession
  )({
    servers: mcpCalls?.servers ?? {},
    authoredServers: workerContext.runtime.opencodeMcpJson,
    placement: mcpCalls?.placement ?? runtimePlacement(environment),
    env: mcpCalls?.env ?? {},
    logger: input.logger,
    signal: input.run?.signal ?? new AbortController().signal,
    workItems:
      workItemGrants && workItemsApi
        ? {
            taskRunId: workerContext.task.id,
            claimToken: input.claimToken,
            api: workItemsApi,
          }
        : undefined,
    store:
      storeGrants && storeApi
        ? {
            taskRunId: workerContext.task.id,
            claimToken: input.claimToken,
            api: storeApi,
          }
        : undefined,
    files:
      filesGrants && filesApi
        ? {
            taskRunId: workerContext.task.id,
            claimToken: input.claimToken,
            api: filesApi,
          }
        : undefined,
  });
  input.registerSecretValues([bridge.token]);
  return bridge;
}

/** Where a step's runner runs: its runtime container, else the host checkout. */
function runtimePlacement(environment: LaunchedRuntime): McpToolCallPlacement {
  return environment.runtimeContainerId
    ? {
        kind: "container",
        containerId: environment.runtimeContainerId,
        workspaceDir: environment.workspaceFolder,
      }
    : { kind: "host", workspaceDir: environment.workspacePath };
}

/**
 * Runs the code step, giving `fn` the env for `mcpBridge` when set. If the step
 * fails, the files it left in its artifacts folder are saved before the error
 * is rethrown, since the caller then removes the workspace. A cancelled run
 * saves nothing: the server no longer accepts its uploads.
 */
export async function runCodeStepBranch(input: {
  deps: ProcessProjectWorkDeps;
  logger: ProjectWorkLogger;
  reporter: WorkReporter;
  workerContext: TaskRunWorkerContext;
  environment: LaunchedRuntime;
  taskRunId: StartedClaimedTask["taskRunId"];
  claimToken: string;
  run?: RunHandle | undefined;
  localRuntimeSessionId: string;
  stepEnv: Readonly<Record<string, string>>;
  mcpBridge: McpBridgeSession | null;
  onOutputLine?: OnCodeStepOutputLine | undefined;
}): Promise<void> {
  const { workerContext, environment, mcpBridge: bridge } = input;
  const entrypointJson = workerContext.task.entrypointJson;
  if (!entrypointJson) {
    throw new Error(
      `Task ${workerContext.task.id} is kind "code" but has no entrypointJson`,
    );
  }

  const resolvedRuntime = environment.resolvedEnvironment.runtime;
  const runtime =
    resolvedRuntime.kind === "managed"
      ? resolveManagedRuntime(resolvedRuntime.id).definition.runtime
      : undefined;

  input.logger.log("step", "Starting code task", {
    taskRunId: input.taskRunId,
    localRuntimeSessionId: input.localRuntimeSessionId,
    ...("kind" in entrypointJson
      ? {
          package: `${entrypointJson.package}@${entrypointJson.resolvedVersion}`,
          module: entrypointJson.module,
          factory: entrypointJson.factory,
        }
      : { sourceFile: entrypointJson.sourceFile }),
    stepKey: workerContext.task.key,
  });
  input.reporter.event({
    type: "task:agent-running",
    taskRunId: input.taskRunId,
  });

  try {
    await executeCodeStep(
      {
        environment: {
          workspacePath: environment.workspacePath,
          workspaceFolder: environment.workspaceFolder,
          runtimeContainerId: environment.runtimeContainerId,
        },
        entrypointJson,
        stepKey: workerContext.task.key,
        declaredErrors: workerContext.task.declaredErrors,
        runtime,
        inputJson: workerContext.task.inputJson,
        run: workerContext.run,
        stepEnv: bridge
          ? { ...input.stepEnv, ...mcpBridgeStepEnv(bridge) }
          : input.stepEnv,
      },
      {
        runCommand: input.deps.runCodeStepCommand,
        libraryCache: input.deps.libraryCache,
        onOutputLine: input.onOutputLine,
        onLog: (message, details) => {
          input.logger.log("step", message, {
            taskRunId: input.taskRunId,
            ...details,
          });
        },
      },
    );
  } catch (error) {
    if (input.run?.abortReason() !== "cancelled") {
      await collectStepArtifactsOnFailure(
        input.deps,
        {
          taskRunId: input.taskRunId,
          claimToken: input.claimToken,
          environment,
        },
        input.logger,
      );
    }
    throw error;
  }
  input.logger.log("step", "Code task completed", {
    taskRunId: input.taskRunId,
    localRuntimeSessionId: input.localRuntimeSessionId,
  });
}

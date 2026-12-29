import { readFile, writeFile } from "node:fs/promises";
import type { ResolvedEnvironment } from "@scarn/shared-core/environment";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type {
  DevcontainerLauncher,
  DevcontainerLaunchProgress,
  DevcontainerLaunchProgressLevel,
} from "../../../runtime/runtime-service/application/devcontainer-launcher";
import type { WorkReporter } from "../contracts/work-reporter";
import type { WorkspaceManager } from "../../../runtime/runtime-service/application/workspace-manager";
import {
  parseDevcontainerConfigContent,
  parseDevcontainerWorkspaceFolderFromContent,
} from "../../../runtime/runtime-service/infra/local-devcontainer-jsonc";
import { logWork } from "../application/work-logger";
import {
  resolveManagedRuntime,
  type ResolvedManagedRuntime,
} from "../../../runtime/runtime-service/domain/managed-runtimes";
import {
  writeImageRuntimeConfig,
  writeManagedRuntimeConfig,
} from "../../../runtime/runtime-service/infra/managed-runtime-config";
import { toImageRuntimeError } from "../../../runtime/runtime-service/infra/image-runtime-errors";
import type { ProjectWorkLogger } from "../contracts/process-project-work-types";
import { prepareMcpBridgeDevcontainer } from "./local-mcp-call-launch";

export const execFileAsync = promisify(execFile);

/**
 * Resolve the devcontainer config to launch. When the step requested one
 * explicitly, a failure is rethrown naming the branch the clone was checked out
 * on (the launcher only knows the workspace and path), so the step fails before
 * the container launch with the path and the branch it was looked up on.
 */
export async function resolveDevcontainerConfig(input: {
  devcontainerLauncher: DevcontainerLauncher;
  workspacePath: string;
  requestedConfigPath: string | null | undefined;
  lookupBranch: string;
}): Promise<string> {
  try {
    return await input.devcontainerLauncher.resolveConfigPath({
      workspacePath: input.workspacePath,
      configPath: input.requestedConfigPath,
    });
  } catch (error) {
    if (typeof input.requestedConfigPath !== "string") {
      throw error;
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${reason} (branch "${input.lookupBranch}")`, {
      cause: error,
    });
  }
}

export async function selectLaunchRuntimeConfig(input: {
  devcontainerLauncher: DevcontainerLauncher;
  workspacePath: string;
  lookupBranch: string;
  runtime: ResolvedEnvironment["runtime"];
  installPipelineBuilder: boolean;
}): Promise<{
  devcontainerConfigPath: string;
  managedRuntime: ResolvedManagedRuntime | null;
}> {
  if (input.runtime.kind === "devcontainer") {
    return {
      devcontainerConfigPath: await resolveDevcontainerConfig({
        ...input,
        requestedConfigPath: input.runtime.config,
      }),
      managedRuntime: null,
    };
  }
  if (input.runtime.kind === "image") {
    return {
      devcontainerConfigPath: await writeImageRuntimeConfig({
        workspacePath: input.workspacePath,
        ref: input.runtime.ref,
      }),
      managedRuntime: null,
    };
  }
  if (input.runtime.kind !== "managed")
    throw new Error("Host runtime has no container config");
  const managedRuntime = resolveManagedRuntime(input.runtime.id);
  const devcontainerConfigPath = await writeManagedRuntimeConfig({
    workspacePath: input.workspacePath,
    id: managedRuntime.id,
    installPipelineBuilder: input.installPipelineBuilder,
  });
  return {
    devcontainerConfigPath,
    managedRuntime,
  };
}

/**
 * Awaits a container launch phase, rethrowing an image runtime's Docker failure
 * (pull denied, image not found, wrong platform, no `sh`) as an error that
 * names the image and the fix.
 */
export async function withImageRuntimeErrors<T>(
  runtime: ResolvedEnvironment["runtime"],
  phase: Promise<T>,
): Promise<T> {
  try {
    return await phase;
  } catch (error) {
    if (runtime.kind !== "image") throw error;
    throw toImageRuntimeError(error, runtime.ref);
  }
}

/**
 * The devcontainer CLI's progress sink: each line goes to the reporter (the
 * terminal's rolling live window) and to the durable feed, shipped as it
 * appears at the CLI's own severity so errors survive the ship-level filter.
 */
export function containerProgressHandler(input: {
  reporter: WorkReporter;
  taskRunId: string;
  onLogLine?:
    | ((line: string, level: DevcontainerLaunchProgressLevel) => void)
    | undefined;
}): (progress: DevcontainerLaunchProgress) => void {
  return ({ kind, phase, level }) => {
    input.reporter.event({
      type: "task:runtime-container-progress",
      taskRunId: input.taskRunId,
      kind,
      phase,
      level,
    });
    input.onLogLine?.(phase, level);
  };
}

/**
 * Resolves the devcontainer config of a container launch and its workspace
 * folder: the cloned repo's config, or for a managed runtime one synthesized
 * into the clone. Only a code step (no agent) runs pipeline-builder code, so
 * only it installs the pipeline-builder dependencies. The agent-facing
 * workspace folder is the declared `workspaceFolder`, or the CLI convention
 * `/workspaces/<basename>`. A code step serving an MCP bridge also gets its
 * config patched to reach the worker host (`prepareMcpBridgeDevcontainer`).
 */
export async function prepareLaunchDevcontainer(input: {
  devcontainerLauncher: DevcontainerLauncher;
  sessionId: string;
  workspacePath: string;
  lookupBranch: string;
  runtime: ResolvedEnvironment["runtime"];
  installPipelineBuilder: boolean;
  servesMcpBridge: boolean;
  logger?: ProjectWorkLogger | undefined;
}): Promise<{
  devcontainerConfigPath: string;
  managedRuntime: ResolvedManagedRuntime | null;
  agentWorkspaceFolder: string;
}> {
  const { workspacePath } = input;
  const { devcontainerConfigPath, managedRuntime } =
    await selectLaunchRuntimeConfig({
      devcontainerLauncher: input.devcontainerLauncher,
      workspacePath,
      lookupBranch: input.lookupBranch,
      runtime: input.runtime,
      installPipelineBuilder: input.installPipelineBuilder,
    });
  if (managedRuntime) {
    input.logger?.log(
      "runtime",
      `managed runtime ${managedRuntime.id} (${managedRuntime.definition.image})`,
    );
  }
  if (input.runtime.kind === "image") {
    input.logger?.log("runtime", `image runtime ${input.runtime.ref}`);
  }
  const devcontainerWorkspaceFolder = await resolveDevcontainerWorkspaceFolder({
    workspacePath,
    devcontainerConfigPath,
  });
  const agentWorkspaceFolder =
    devcontainerWorkspaceFolder ??
    `/workspaces/${path.basename(workspacePath)}`;
  logWork("runtime", "Resolved devcontainer config", {
    sessionId: input.sessionId,
    devcontainerConfigPath,
    devcontainerWorkspaceFolder,
    agentWorkspaceFolder,
  });
  if (input.servesMcpBridge) {
    await prepareMcpBridgeDevcontainer({
      workspacePath,
      devcontainerConfigPath,
    });
  }
  return { devcontainerConfigPath, managedRuntime, agentWorkspaceFolder };
}

/**
 * Resolve the devcontainer's own `workspaceFolder` from its (cloned) config, if
 * one is declared. Returns `null` when the config omits it (the CLI then mounts
 * at `/workspaces/<basename>`). With the single-container model, OpenCode runs
 * inside the devcontainer, so this is the agent-facing workspace folder.
 */
export async function resolveDevcontainerWorkspaceFolder(input: {
  workspacePath: string;
  devcontainerConfigPath: string;
}): Promise<string | null> {
  try {
    const configContent = await readFile(
      path.join(input.workspacePath, input.devcontainerConfigPath),
      "utf8",
    );
    return parseDevcontainerWorkspaceFolderFromContent(
      configContent,
      input.workspacePath,
    );
  } catch {
    return null;
  }
}

/**
 * Merges `envVars` into the `containerEnv` field of the cloned devcontainer.json.
 * `containerEnv` entries are passed as `-e KEY=VALUE` to `docker run` by the
 * devcontainers CLI, so they are baked into the container's persistent environment
 * and visible to all processes — including bare `docker exec env` calls.
 *
 * The devcontainer.json in the cloned workspace is ephemeral, so mutating it
 * here is safe and does not affect the user's source repo.
 *
 * devcontainer.json may contain JS-style `// comments`, which JSON.parse
 * cannot handle. We do a targeted string patch rather than a full parse/rewrite
 * to avoid corrupting the file.
 */
export async function patchDevcontainerEnv(
  workspacePath: string,
  devcontainerConfigPath: string,
  envVars: Record<string, string>,
): Promise<void> {
  const configAbsPath = path.join(workspacePath, devcontainerConfigPath);
  const raw = await readFile(configAbsPath, "utf8");
  const parsed = parseDevcontainerConfigContent(raw) as Record<string, unknown>;

  // Merge: our vars extend existing containerEnv without overwriting user-defined ones.
  const existing =
    parsed["containerEnv"] && typeof parsed["containerEnv"] === "object"
      ? (parsed["containerEnv"] as Record<string, string>)
      : {};
  parsed["containerEnv"] = { ...envVars, ...existing };

  await writeFile(configAbsPath, JSON.stringify(parsed, null, 2), "utf8");
}

export async function inspectContainerHealthStatus(
  containerId: string,
): Promise<string> {
  try {
    const { stdout } = await execFileAsync("docker", [
      "inspect",
      "--format",
      "{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}",
      containerId,
    ]);
    return stdout.trim() || "unknown";
  } catch (error) {
    return `unreachable:${error instanceof Error ? error.message : String(error)}`;
  }
}

/**
 * Tear down the single runtime: the devcontainer (which also hosts OpenCode) and
 * the cloned workspace. There is no AI container or session network to remove.
 */
export async function cleanupEnvironment(input: {
  workspacePath: string | null;
  devcontainerId: string | null;
  deps: {
    workspaceManager: WorkspaceManager;
    devcontainerLauncher: DevcontainerLauncher;
  };
}) {
  logWork("runtime", "Cleaning up local runtime environment", {
    workspacePath: input.workspacePath,
    devcontainerId: input.devcontainerId,
  });

  await Promise.allSettled([
    input.devcontainerId
      ? input.deps.devcontainerLauncher.stop(input.devcontainerId)
      : Promise.resolve(),
    input.workspacePath
      ? input.deps.workspaceManager.removeWorkspace(input.workspacePath)
      : Promise.resolve(),
  ]);

  logWork("runtime", "Local runtime environment cleanup complete", {
    workspacePath: input.workspacePath,
    devcontainerId: input.devcontainerId,
  });
}

/**
 * The host env of `devcontainer up`: the step's setup variables (D13) plus
 * Scarn's own, which win on a name clash.
 */
export function devcontainerHostEnv(
  setupEnv: Readonly<Record<string, string>> | undefined,
  gitCacheDir: string | null | undefined,
): { hostEnv?: Record<string, string> } {
  const hostEnv: Record<string, string> = {
    ...setupEnv,
    ...(gitCacheDir ? { SCARN_GIT_CACHE_DIR: gitCacheDir } : {}),
  };
  return Object.keys(hostEnv).length > 0 ? { hostEnv } : {};
}

/**
 * Step 3c of the single-container launch: when the worker offers git
 * credentials and the step's repo leaves `gitCredentials` at `"auto"`, open a
 * per-run git credential relay session and patch the cloned devcontainer.json
 * with its helper mount, host-gateway run args and `GIT_CONFIG_*` container
 * env. The relay is on by default, so a devcontainer that cannot take it
 * launches without it instead of failing. Kept out of the orchestrator so its
 * line count and logic stay small.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { RepoConfig } from "@scarn/shared-core/steps";
import {
  isUuidV7,
  parseUuidV7,
  type UuidV7,
} from "../../../common/contracts/uuid-v7";
import type {
  GitCredentialRunContext,
  IssueTaskRunGitCredential,
} from "../../../runtime/git-credentials/application/git-credential-source";
import type { CloneRepositoryResult } from "../../../runtime/runtime-service/application/git-clone-service";
import type { HostGitAuth } from "../../../runtime/runtime-service/application/host-git-auth";
import { startStopwatch } from "../../../lib/elapsed";
import type { GitCredentialRelaySession } from "../../../runtime/git-credentials/infra";
import {
  patchDevcontainerMounts,
  patchDevcontainerRunArgs,
} from "../../../runtime/runtime-service/infra/devcontainer-mount-injection";
import { parseDevcontainerConfigContent } from "../../../runtime/runtime-service/infra/local-devcontainer-jsonc";
import type { ProjectWorkLogger } from "../contracts/process-project-work-types";
import { logWork } from "../application/work-logger";
import { patchDevcontainerEnv } from "./local-project-runtime-environment-helpers";
import type { LocalProjectRuntimeEnvironmentDeps } from "./local-project-runtime-environment-deps";

const LOG_SCOPE = "git-credentials";

/**
 * Returns `null` when the worker has git credentials off, the repo has none
 * or opts out, or the devcontainer cannot take the relay (logged). Otherwise
 * opens the session and patches the devcontainer config; the session is
 * stopped before rethrowing if any patch fails.
 */
export async function prepareGitCredentialRelay(input: {
  deps: Pick<
    LocalProjectRuntimeEnvironmentDeps,
    "openGitCredentialRelaySession"
  >;
  repo: RepoConfig;
  sessionId: UuidV7;
  /** `taskRunId` is parsed as a UUID v7 only when a session opens. */
  runContext: Omit<GitCredentialRunContext, "taskRunId" | "access"> & {
    taskRunId: string;
  };
  workspacePath: string;
  devcontainerConfigPath: string;
  /** A chat run: its agent pushes its own branches, so push isn't disabled. */
  allowPush?: boolean | undefined;
  logger?: ProjectWorkLogger | undefined;
  onSecretValues?: ((values: readonly string[]) => void) | undefined;
}): Promise<GitCredentialRelaySession | null> {
  const open = input.deps.openGitCredentialRelaySession;
  if (open === null || input.repo.gitCredentials !== "auto") {
    return null;
  }

  const config = await readDevcontainerConfig(
    input.workspacePath,
    input.devcontainerConfigPath,
  );
  const skipReason = relaySkipReason(config);
  if (skipReason !== null) {
    const line = `Git credentials not offered to this container: ${skipReason}.`;
    logWork(LOG_SCOPE, line, { sessionId: input.sessionId });
    input.logger?.log(LOG_SCOPE, line);
    return null;
  }

  const session = await open({
    sessionId: input.sessionId,
    runContext: {
      ...input.runContext,
      taskRunId: parseUuidV7(input.runContext.taskRunId),
      access: input.allowPush === true ? "write" : "read",
    },
    rewriteSshUrls: !("SSH_AUTH_SOCK" in config.containerEnv),
    allowPush: input.allowPush,
    logger: input.logger,
    onSecretValues: input.onSecretValues ?? (() => undefined),
  });
  try {
    await patchDevcontainerMounts(
      input.workspacePath,
      input.devcontainerConfigPath,
      [session.mount],
    );
    await patchDevcontainerRunArgs(
      input.workspacePath,
      input.devcontainerConfigPath,
      session.runArgs,
    );
    await patchDevcontainerEnv(
      input.workspacePath,
      input.devcontainerConfigPath,
      session.containerEnv,
    );
  } catch (error) {
    await session.stop();
    throw error;
  }
  logWork("runtime", "Patched devcontainer.json for git credential relay", {
    sessionId: input.sessionId,
    devcontainerConfigPath: input.devcontainerConfigPath,
  });
  return session;
}

type HostGitAuthLaunchInput = {
  repo: RepoConfig;
  gitUrl: string;
  claimToken: string;
  repoAppCovered?: boolean | undefined;
  issueGitCredential?: IssueTaskRunGitCredential | undefined;
  logger?: ProjectWorkLogger | undefined;
};

/**
 * Step 1 of the launch: clone the run's repo with the run's
 * {@link HostGitAuth}, which the caller reuses for branch setup and push.
 */
export async function cloneLaunchRepository(
  deps: Pick<
    LocalProjectRuntimeEnvironmentDeps,
    "hostGitAuth" | "gitCloneService"
  >,
  input: HostGitAuthLaunchInput,
  target: { workspacePath: string; taskRunId: string },
): Promise<{
  cloneResult: CloneRepositoryResult;
  hostGitAuth: HostGitAuth | undefined;
}> {
  const hostGitAuth = buildHostGitAuth(deps, input, target.taskRunId);
  const elapsed = startStopwatch();
  const cloneResult = await deps.gitCloneService.cloneRepository({
    gitUrl: input.gitUrl,
    workspacePath: target.workspacePath,
    logger: input.logger,
    auth: hostGitAuth,
  });
  input.logger?.log("runtime", `repository cloned in ${elapsed()}`);
  return { cloneResult, hostGitAuth };
}

/**
 * The run's {@link HostGitAuth} for the worker's own git, or `undefined`
 * (machine credentials) when the worker offers no git credentials or the
 * repo opts out with `gitCredentials` other than `"auto"`.
 */
export function buildHostGitAuth(
  deps: Pick<LocalProjectRuntimeEnvironmentDeps, "hostGitAuth">,
  input: HostGitAuthLaunchInput,
  taskRunId: string,
): HostGitAuth | undefined {
  if (deps.hostGitAuth === undefined || input.repo.gitCredentials !== "auto") {
    return undefined;
  }
  if (!isUuidV7(taskRunId)) {
    return undefined;
  }
  return deps.hostGitAuth(launchGitCredentialRunContext(input, taskRunId));
}

/** The run context a credential source scopes itself by, without `access`. */
export function launchGitCredentialRunContext<TaskRunId extends string>(
  input: Omit<HostGitAuthLaunchInput, "repo">,
  taskRunId: TaskRunId,
): Omit<GitCredentialRunContext, "taskRunId" | "access"> & {
  taskRunId: TaskRunId;
} {
  return {
    taskRunId,
    claimToken: input.claimToken,
    repoGitUrl: input.gitUrl,
    appCovered: input.repoAppCovered ?? false,
    issueGitCredential: input.issueGitCredential ?? null,
  };
}

type DevcontainerConfigView = {
  isCompose: boolean;
  containerEnv: Record<string, unknown>;
};

async function readDevcontainerConfig(
  workspacePath: string,
  devcontainerConfigPath: string,
): Promise<DevcontainerConfigView> {
  const raw = await readFile(
    path.join(workspacePath, devcontainerConfigPath),
    "utf8",
  );
  const parsed = parseDevcontainerConfigContent(raw) as Record<string, unknown>;
  const containerEnv = parsed["containerEnv"];
  return {
    isCompose: "dockerComposeFile" in parsed,
    containerEnv:
      containerEnv && typeof containerEnv === "object"
        ? (containerEnv as Record<string, unknown>)
        : {},
  };
}

function relaySkipReason(config: DevcontainerConfigView): string | null {
  if (config.isCompose) {
    return "compose-based devcontainers cannot take the helper mount";
  }
  if ("GIT_CONFIG_COUNT" in config.containerEnv) {
    return "containerEnv already sets GIT_CONFIG_COUNT";
  }
  return null;
}

import os from "node:os";
import path from "node:path";
import type { Logger } from "@scarn/observability/logging/host";
import type { GitCredentialRunContext } from "../../../runtime/git-credentials/application/git-credential-source";
import type { HostGitAuth } from "../../../runtime/runtime-service/application/host-git-auth";
import {
  createGitCredentialRelaySessionOpener,
  createHostGitAuth,
  resolveGitCredentialRelayConfig,
  selectGitCredentialSourceFactory,
  type OpenGitCredentialRelaySession,
} from "../../../runtime/git-credentials/infra";
import type { DevcontainerLauncher } from "../../../runtime/runtime-service/application/devcontainer-launcher";
import type { GitCloneService } from "../../../runtime/runtime-service/application/git-clone-service";
import type { GitCommitPushService } from "../../../runtime/runtime-service/application/git-commit-push-service";
import type { SubmoduleService } from "../../../runtime/runtime-service/application/submodule-service";
import type { WorkspaceManager } from "../../../runtime/runtime-service/application/workspace-manager";
import { DevcontainerCliLauncher } from "../../../runtime/runtime-service/infra/devcontainer-cli-launcher";
import { DevcontainerOpencodeBootstrap } from "../../../runtime/runtime-service/infra/devcontainer-opencode-bootstrap";
import { HostOpencodeBootstrap } from "../../../runtime/runtime-service/infra/host-opencode-bootstrap";
import { createGitCloneService } from "../../../runtime/runtime-service/infra/create-git-clone-service";
import { GitCliCommitPushService } from "../../../runtime/runtime-service/infra/git-cli-commit-push-service";
import { GitCliSubmoduleService } from "../../../runtime/runtime-service/infra/git-cli-submodule-service";
import { LocalWorkspaceManager } from "../../../runtime/runtime-service/infra/local-workspace-manager";
import {
  loadOpencodeCredentials,
  type OpencodeCredentialLoader,
} from "../../../runtime/runtime-service/infra/opencode-credential-source";
import { OpencodeRuntimePayloadProvisioner } from "../../../runtime/runtime-service/infra/opencode-runtime-payload-provisioner";
import type { ProviderAccessResolver } from "../contracts/agent-runtime/provider-access-resolver";
import type { RuntimeConfigMaterializer } from "../contracts/agent-runtime/runtime-config-materializer";
import { DirectProviderAccessResolver } from "./provider-access/direct-provider-access-resolver";
import { SessionRuntimeConfigMaterializer } from "./provider-access/session-runtime-config-materializer";
import { GitCliRepoContext, type RepoContextGit } from "./git-cli-repo-context";
import { readGitCommit } from "./git-commit";

export type LocalProjectRuntimeEnvironmentDeps = {
  workspaceManager: WorkspaceManager;
  gitCloneService: GitCloneService;
  readGitCommit: typeof readGitCommit;
  /**
   * The git mirror cache dir `gitCloneService` reads from, exported to the
   * devcontainer CLI's host environment. `null` when the cache is off; absent
   * when the clone service was injected and has no known cache dir.
   */
  gitCacheDir?: string | null | undefined;
  gitCommitPushService: GitCommitPushService;
  /** Parks a chat run's clone on its pinned commit. */
  repoContextGit: RepoContextGit;
  submoduleService: SubmoduleService;
  devcontainerLauncher: DevcontainerLauncher;
  // Scarn-managed OpenCode runtime payload + in-devcontainer bootstrap +
  // provider-access resolution/materialization.
  payloadProvisioner: OpencodeRuntimePayloadProvisioner;
  opencodeBootstrap: DevcontainerOpencodeBootstrap;
  hostOpencodeBootstrap: HostOpencodeBootstrap;
  providerAccessResolver: ProviderAccessResolver;
  runtimeConfigMaterializer: RuntimeConfigMaterializer;
  /** Loads the user's provider credentials injected into each session. */
  loadCredentials: OpencodeCredentialLoader;
  /**
   * Opens the per-run git credential relay for `gitCredentials: "auto"` steps.
   * `null` when this worker offers no git credentials (`SCARN_GIT_CREDENTIALS=off`,
   * or a dry run).
   */
  openGitCredentialRelaySession: OpenGitCredentialRelaySession | null;
  /**
   * Credentials for the worker's own git (clone, cache, base fetch, push),
   * picked by `SCARN_GIT_CREDENTIAL_SOURCE` like the relay's source. Machine
   * credentials when absent.
   */
  hostGitAuth?:
    | ((context: Omit<GitCredentialRunContext, "access">) => HostGitAuth)
    | undefined;
};

/**
 * Builds the production deps for the single-container launch orchestrator. The
 * clone service comes from the shared `createGitCloneService` factory, configured
 * from `{...process.env, ...localEnvVars}`, so the real and dry-run
 * orchestrators share one code path. Throws a `ConfigurationError` for an
 * invalid git cache or git credential relay setting. `overrides` replace individual deps (the dry run
 * swaps in a safe provider-access resolver).
 */
export function buildLocalProjectRuntimeDeps(
  logger: Logger,
  localEnvVars: Record<string, string>,
  overrides: Partial<LocalProjectRuntimeEnvironmentDeps> = {},
): LocalProjectRuntimeEnvironmentDeps {
  const env = { ...process.env, ...localEnvVars };
  const { gitCloneService, cacheDir } = createGitCloneService(env, logger);
  const gitCredentialRelayConfig = resolveGitCredentialRelayConfig(env);
  return {
    workspaceManager: new LocalWorkspaceManager(),
    gitCloneService,
    readGitCommit,
    gitCacheDir: cacheDir,
    gitCommitPushService: new GitCliCommitPushService(logger),
    repoContextGit: new GitCliRepoContext(),
    submoduleService: new GitCliSubmoduleService(logger),
    devcontainerLauncher: new DevcontainerCliLauncher(),
    payloadProvisioner: new OpencodeRuntimePayloadProvisioner(),
    opencodeBootstrap: new DevcontainerOpencodeBootstrap(),
    hostOpencodeBootstrap: new HostOpencodeBootstrap(),
    providerAccessResolver: new DirectProviderAccessResolver({ logger }),
    runtimeConfigMaterializer: new SessionRuntimeConfigMaterializer({
      outputBaseDir: path.join(os.tmpdir(), "scarn-provider-config"),
    }),
    loadCredentials: loadOpencodeCredentials,
    openGitCredentialRelaySession: gitCredentialRelayConfig.enabled
      ? createGitCredentialRelaySessionOpener({
          config: gitCredentialRelayConfig,
          sourceFactory: selectGitCredentialSourceFactory(
            gitCredentialRelayConfig.sourceMode,
          ),
        })
      : null,
    hostGitAuth: gitCredentialRelayConfig.enabled
      ? (runContext) =>
          createHostGitAuth({
            setting: gitCredentialRelayConfig.sourceMode,
            runContext,
          })
      : undefined,
    ...overrides,
  };
}

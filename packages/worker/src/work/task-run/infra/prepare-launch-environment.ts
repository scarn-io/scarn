import {
  readEnvironmentDefinition,
  type EnvironmentDefinition,
  type EnvironmentError,
} from "@scarn/shared-core/environment";
import {
  applyEnvironmentInputs,
  dryRunEnvironmentInputVars,
} from "../application/resolve-environment-inputs";
import type { HostGitAuth } from "../../../runtime/runtime-service/application/host-git-auth";
import type { LaunchedRuntimeOrchestrator } from "../contracts/process-project-work-types";
import type { LocalProjectRuntimeEnvironmentDeps } from "./local-project-runtime-environment-deps";
import {
  setUpCommitCheckout,
  setUpLaunchBranches,
} from "./launch-branch-setup";
import { resolveLaunchEnvironment } from "./resolve-launch-environment";
import { buildEnvironmentDiagnostics } from "../contracts/environment-diagnostics";
import { withInferredMcpEnv } from "../application/resolve-step-env";
import {
  renderBaseBranch,
  renderCommitSha,
} from "../application/render-base-branch";

/**
 * The environment's vars with its inputs applied (`applyEnvironmentInputs`),
 * before `repo.baseBranch` or `repo.sha` reads them. A launch without step
 * input (a dry run) renders only literal bindings and defaults. Input values
 * are logged: they are not secret.
 */
function withEnvironmentInputs(
  input: Parameters<LaunchedRuntimeOrchestrator["launch"]>[0],
  definition: EnvironmentDefinition | EnvironmentError,
): EnvironmentDefinition {
  if (definition instanceof Error) throw definition;
  if (input.stepInputJson === undefined) {
    return {
      ...definition,
      envVars: dryRunEnvironmentInputVars(
        input.environment,
        definition.envVars,
      ),
    };
  }
  const applied = applyEnvironmentInputs({
    environment: input.environment,
    vars: definition.envVars,
    inputJson: input.stepInputJson,
  });
  if (applied.inputs !== null && Object.keys(applied.inputs).length > 0) {
    input.logger?.log(
      "runtime",
      `Environment inputs: ${JSON.stringify(applied.inputs)}`,
    );
  }
  return { ...definition, envVars: applied.vars };
}

/** Validates the run's environment before branch selection and inspects runtime files after checkout. */
export async function prepareLaunchEnvironment(
  input: Parameters<LaunchedRuntimeOrchestrator["launch"]>[0],
  deps: LocalProjectRuntimeEnvironmentDeps,
  workspacePath: string,
  defaultBranch: string,
  auth?: HostGitAuth,
) {
  const { repo } = input;
  const environmentDefinition = withEnvironmentInputs(
    input,
    readEnvironmentDefinition(input.environment),
  );
  const renderContext = {
    inputJson: input.stepInputJson,
    envVars: environmentDefinition.envVars,
    workerEnv: { ...process.env, ...input.localEnvVars },
    environmentLabel:
      input.environment?.kind === "named" && "version" in input.environment
        ? `environment ${input.environment.name} v${String(input.environment.version)}`
        : undefined,
  };
  const branches =
    repo.mode === "commit"
      ? await setUpCommitCheckout({
          repoContextGit: deps.repoContextGit,
          workspacePath,
          commit: renderCommitSha(repo.sha, renderContext),
          auth,
        })
      : await setUpLaunchBranches({
          auth,
          gitCommitPushService: deps.gitCommitPushService,
          workspacePath,
          resolvedBranch: defaultBranch,
          repo,
          stepKey: input.stepKey,
          taskRunId: input.currentExecutionInfo.taskRunId,
          baseWorkBranch: input.baseWorkBranch,
          stepBaseBranch:
            input.stepBaseBranch !== undefined
              ? input.stepBaseBranch
              : renderBaseBranch(repo.baseBranch, renderContext),
          localEnvVars: input.localEnvVars ?? {},
          repoContextGit: deps.repoContextGit,
          repoContext: input.repoContext,
          logger: input.logger,
        });
  const resolved = await resolveLaunchEnvironment(
    input,
    workspacePath,
    branches.devcontainerLookupBranch,
    environmentDefinition,
  );
  const environmentDiagnostics = buildEnvironmentDiagnostics(
    resolved.resolvedEnvironment,
    {
      definitionVersion:
        input.environment?.kind === "named" && "version" in input.environment
          ? { name: input.environment.name, version: input.environment.version }
          : null,
      checkoutCommit: await deps.readGitCommit(workspacePath, "HEAD"),
      branch: branches.devcontainerLookupBranch,
      branches: branches.branches,
    },
    withInferredMcpEnv(
      resolved.resolvedEnvironment.envVars,
      [],
      input.opencodeMcpJson,
    ),
    input.localEnvVars,
  );
  const logDiagnostics = () =>
    input.logger?.log(
      "runtime",
      `Environment resolved: ${JSON.stringify(environmentDiagnostics)}`,
    );
  const resolveMcp = resolved.resolveMcpEnv;
  const resolveMcpEnv: typeof resolveMcp = resolveMcp
    ? (refs) => {
        const env = resolveMcp(refs);
        environmentDiagnostics.vars = buildEnvironmentDiagnostics(
          resolved.resolvedEnvironment,
          environmentDiagnostics,
          withInferredMcpEnv(
            resolved.resolvedEnvironment.envVars,
            refs,
            input.opencodeMcpJson,
          ),
          input.localEnvVars,
        ).vars;
        logDiagnostics();
        return env;
      }
    : undefined;
  if (!resolveMcpEnv || !resolved.resolveMcpServers) logDiagnostics();
  return {
    ...branches,
    ...resolved,
    resolveMcpEnv,
    environmentDiagnostics,
  };
}

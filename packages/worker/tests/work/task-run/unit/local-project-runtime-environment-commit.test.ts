/**
 * A `Repo.commit(sha)` step at launch: `sha` is rendered before checkout, the
 * workspace is put on that commit whatever branch the server, the worker or
 * the project names, and nothing can be committed or pushed.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { RepoConfig } from "@scarn/shared-core/steps";
import { CommitNotFoundError } from "../../../../src/work/task-run/application/commit-not-found-error";
import { RepoBranchInvalidError } from "../../../../src/work/task-run/application/repo-branch-invalid-error";
import { MissingStepEnvError } from "../../../../src/work/task-run/application/resolve-step-env";
import { DefaultLocalProjectRuntimeEnvironmentOrchestrator } from "../../../../src/work/task-run/infra/local-project-runtime-environment";
import {
  buildLaunchInput,
  buildOrchestratorFakeDeps,
  FakeGitCommitPushService,
  rejectionOf,
  type CallLog,
} from "./helpers/orchestrator-launch-fakes";

const SHA = "b".repeat(40);

const shaEnvironment = {
  kind: "inline" as const,
  envJson: [
    {
      name: "SHA",
      source: "inherit" as const,
      from: "CI_SHA",
      secret: false,
      optional: false,
    },
  ],
};

function commitRepo(
  sha: string,
  gitCredentials: "auto" | "none" = "none",
): RepoConfig {
  return { mode: "commit", sha, gitCredentials };
}

describe("a commit repo at launch", () => {
  let directory: string;
  let workspacePath: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "orchestrator-commit-"));
    workspacePath = path.join(directory, "repo");
    await mkdir(workspacePath);
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  function setup() {
    const log: CallLog = [];
    const commitPush = new FakeGitCommitPushService(log);
    const deps = buildOrchestratorFakeDeps({
      workspacePath,
      providerOutputDir: path.join(directory, "provider"),
      log,
      gitCommitPushService: commitPush,
    });
    deps.readGitCommit = () =>
      Promise.resolve(deps.repoContextGit.detachedCheckoutCalls.at(-1) ?? "");
    const orchestrator = new DefaultLocalProjectRuntimeEnvironmentOrchestrator(
      undefined,
      deps,
    );
    const input = { ...buildLaunchInput(), stepKey: "ci" };
    return { orchestrator, deps, commitPush, input };
  }

  test("checks out the commit, ignoring every configured branch, and reports it", async () => {
    await mkdir(path.join(workspacePath, ".scarn"), { recursive: true });
    await writeFile(
      path.join(workspacePath, ".scarn/scarn.jsonc"),
      JSON.stringify({ project: "acme/web-app", baseWorkBranch: "config" }),
    );
    const { orchestrator, deps, commitPush, input } = setup();

    const env = await orchestrator.launch({
      ...input,
      repo: commitRepo(SHA),
      baseWorkBranch: "scarn/plan-1",
      localEnvVars: { SCARN_BASE_WORK_BRANCH: "worker-base" },
    });

    expect(deps.repoContextGit.detachedCheckoutCalls).toEqual([SHA]);
    expect(commitPush.checkoutBaseCalls).toEqual([]);
    expect(commitPush.createBranchCalls).toEqual([]);
    expect(env.environmentDiagnostics).toMatchObject({
      checkoutCommit: SHA,
      branch: SHA,
      branches: null,
    });
  });

  test("has no work branch and no way to commit or push", async () => {
    const { orchestrator, input } = setup();
    const env = await orchestrator.launch({ ...input, repo: commitRepo(SHA) });
    expect(env.workBranch).toBeNull();
    expect(env.createdFromBranch).toBeNull();
    expect(env.readPushedChatBranch).toBeUndefined();
    expect(env.commitAndPushWorkBranch).toBeUndefined();
  });

  test("opens a read-only credential relay", async () => {
    const { orchestrator, deps, input } = setup();
    const env = await orchestrator.launch({
      ...input,
      repo: commitRepo(SHA, "auto"),
    });
    await env.cleanup();
    expect(deps.gitCredentialRelay.openInputs).toHaveLength(1);
    expect(deps.gitCredentialRelay.openInputs[0]).toMatchObject({
      allowPush: false,
      runContext: { access: "read" },
    });
  });

  test("renders the sha from the step's input", async () => {
    const { orchestrator, deps, input } = setup();
    await orchestrator.launch({
      ...input,
      repo: commitRepo("{{input.sha}}"),
      stepInputJson: { sha: SHA },
    });
    expect(deps.repoContextGit.detachedCheckoutCalls).toEqual([SHA]);
  });

  test("renders the sha from the step's environment", async () => {
    const { orchestrator, deps, input } = setup();
    await orchestrator.launch({
      ...input,
      environment: shaEnvironment,
      repo: commitRepo("{{env.SHA}}"),
      localEnvVars: { CI_SHA: SHA },
    });
    expect(deps.repoContextGit.detachedCheckoutCalls).toEqual([SHA]);
  });

  test("a variable the worker doesn't set fails before checkout", async () => {
    const { orchestrator, deps, input } = setup();
    const error = await rejectionOf(
      orchestrator.launch({
        ...input,
        environment: shaEnvironment,
        repo: commitRepo("{{env.SHA}}"),
        localEnvVars: {},
      }),
    );
    expect(error).toBeInstanceOf(MissingStepEnvError);
    expect(deps.repoContextGit.detachedCheckoutCalls).toEqual([]);
  });

  test("a value that isn't a full SHA fails before checkout", async () => {
    const { orchestrator, deps, input } = setup();
    const error = await rejectionOf(
      orchestrator.launch({
        ...input,
        repo: commitRepo("{{input.sha}}"),
        stepInputJson: { sha: "main" },
      }),
    );
    expect(error).toBeInstanceOf(RepoBranchInvalidError);
    expect((error as Error).message).toContain("repo.sha");
    expect(deps.repoContextGit.detachedCheckoutCalls).toEqual([]);
  });

  test("a commit missing on origin fails the launch with CommitNotFound", async () => {
    const { orchestrator, deps, input } = setup();
    deps.repoContextGit.missingCommits.add(SHA);
    const error = await rejectionOf(
      orchestrator.launch({ ...input, repo: commitRepo(SHA) }),
    );
    expect(error).toBeInstanceOf(CommitNotFoundError);
    expect(deps.devcontainerLauncher.launchInputs).toEqual([]);
  });
});

/**
 * A chat run through the single-container launch orchestrator: the clone is
 * put on its base branch at the pinned commit (pinning it first on the first
 * run) before the devcontainer starts, with no Scarn work branch and no push;
 * the branch the agent pushed is read back at the end. Shares the launch fakes in `helpers/orchestrator-launch-fakes.ts`.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import type { RepoConfig } from "@scarn/shared-core/steps";
import { buildTaskRunFailurePayload } from "../../../../src/work/task-run/application/build-task-run-failure-payload";
import { DefaultLocalProjectRuntimeEnvironmentOrchestrator } from "../../../../src/work/task-run/infra/local-project-runtime-environment";
import { GitCliRepoContext } from "../../../../src/work/task-run/infra/git-cli-repo-context";
import { EnvironmentNotFoundError } from "@scarn/shared-core/environment";
import {
  environmentLaunchFixture,
  namedEnvironment,
} from "./helpers/environment-launch-fixture";
import {
  buildLaunchInput,
  buildOrchestratorFakeDeps,
  FakeGitCommitPushService,
  FakeRepoContextGit,
  rejectionOf,
  type CallLog,
} from "./helpers/orchestrator-launch-fakes";

const CHAT_REPO: RepoConfig = {
  mode: "readOnly",
  gitCredentials: "none",
  baseBranch: null,
};
const COMMIT_A = "a".repeat(40);
const COMMIT_B = "b".repeat(40);

describe("launch with a repo context (chat run)", () => {
  let workspacePath: string;
  let providerOutputDir: string;

  beforeEach(async () => {
    workspacePath = await mkdtemp(path.join(os.tmpdir(), "orchestrator-ws-"));
    providerOutputDir = await mkdtemp(
      path.join(os.tmpdir(), "orchestrator-provider-"),
    );
  });

  afterEach(async () => {
    await rm(workspacePath, { recursive: true, force: true });
    await rm(providerOutputDir, { recursive: true, force: true });
  });

  function setup(localEnvVars: Record<string, string> = {}) {
    const log: CallLog = [];
    const commitPush = new FakeGitCommitPushService(log);
    const repoContextGit = new FakeRepoContextGit(log);
    const deps = buildOrchestratorFakeDeps({
      workspacePath,
      providerOutputDir,
      log,
      gitCommitPushService: commitPush,
      repoContextGit,
    });
    const inner = new DefaultLocalProjectRuntimeEnvironmentOrchestrator(
      undefined,
      deps,
    );
    const orchestrator = {
      launch: (input: Parameters<typeof inner.launch>[0]) =>
        inner.launch({ localEnvVars, ...input }),
    };
    return { log, deps, commitPush, repoContextGit, orchestrator };
  }

  async function writeProjectConfig(config: Record<string, unknown>) {
    await mkdir(path.join(workspacePath, ".scarn"), { recursive: true });
    await writeFile(
      path.join(workspacePath, ".scarn", "scarn.jsonc"),
      JSON.stringify({ project: "acme/web-app", ...config }),
      "utf8",
    );
  }

  test("first run: pins the configured baseWorkBranch, ignoring the env override, and checks it out at the stored commit", async () => {
    await writeProjectConfig({ baseWorkBranch: "develop" });
    const { log, commitPush, repoContextGit, orchestrator } = setup({
      SCARN_BASE_WORK_BRANCH: "env-branch",
    });
    repoContextGit.branchCommits.set("develop", COMMIT_A);
    const pinBaseCommit = vi.fn(() => Promise.resolve(COMMIT_B));

    const env = await orchestrator.launch({
      ...buildLaunchInput(),
      repo: CHAT_REPO,
      stepKey: "chat",
      repoContext: { write: true, baseCommit: null, pinBaseCommit },
    });

    expect(repoContextGit.resolveCalls).toEqual(["develop"]);
    expect(pinBaseCommit).toHaveBeenCalledWith({
      baseCommit: COMMIT_A,
      baseBranch: "develop",
    });
    expect(repoContextGit.checkoutCalls).toEqual([COMMIT_B]);
    expect(repoContextGit.checkoutBranches).toEqual(["develop"]);
    expect(commitPush.checkoutBaseCalls).toEqual([]);
    expect(commitPush.createBranchCalls).toEqual([]);
    expect(env.workBranch).toBeNull();
    expect(env.createdFromBranch).toBeNull();
    expect(env.commitAndPushWorkBranch).toBeUndefined();
    expect(log.indexOf("checkoutCommit")).toBeGreaterThan(log.indexOf("clone"));
    expect(log.indexOf("checkoutCommit")).toBeLessThan(
      log.indexOf("launchDevcontainer"),
    );
  });

  test("first run without a configured base: pins the cloned default branch", async () => {
    const { repoContextGit, orchestrator } = setup();
    repoContextGit.branchCommits.set("main", COMMIT_A);
    const pinBaseCommit = vi.fn(() => Promise.resolve(COMMIT_A));

    await orchestrator.launch({
      ...buildLaunchInput(),
      repo: CHAT_REPO,
      repoContext: { write: true, baseCommit: null, pinBaseCommit },
    });

    expect(repoContextGit.resolveCalls).toEqual(["main"]);
    expect(pinBaseCommit).toHaveBeenCalledWith({
      baseCommit: COMMIT_A,
      baseBranch: "main",
    });
    expect(repoContextGit.checkoutCalls).toEqual([COMMIT_A]);
  });

  test("first run: an environment does not change the pinned branch", async () => {
    await writeProjectConfig({ baseWorkBranch: "develop" });
    const { repoContextGit, orchestrator } = setup();
    repoContextGit.branchCommits.set("develop", COMMIT_A);
    const pinBaseCommit = vi.fn(() => Promise.resolve(COMMIT_A));
    await orchestrator.launch({
      ...buildLaunchInput(),
      repo: CHAT_REPO,
      environment: {
        kind: "inline",
        runtime: { kind: "managed", id: "bun1" },
      },
      repoContext: { write: true, baseCommit: null, pinBaseCommit },
    });
    expect(repoContextGit.resolveCalls).toEqual(["develop"]);
    expect(pinBaseCommit).toHaveBeenCalledWith({
      baseCommit: COMMIT_A,
      baseBranch: "develop",
    });
    expect(repoContextGit.checkoutCalls).toEqual([COMMIT_A]);
  });

  test("later run: checks out the pinned commit without resolving or reporting", async () => {
    await writeProjectConfig({ baseWorkBranch: "develop" });
    const { repoContextGit, orchestrator } = setup();
    repoContextGit.branchCommits.set("develop", COMMIT_B);
    const pinBaseCommit = vi.fn(() => Promise.resolve(COMMIT_B));

    await orchestrator.launch({
      ...buildLaunchInput(),
      repo: CHAT_REPO,
      repoContext: { write: true, baseCommit: COMMIT_A, pinBaseCommit },
    });

    expect(repoContextGit.resolveCalls).toEqual([]);
    expect(pinBaseCommit).not.toHaveBeenCalled();
    expect(repoContextGit.checkoutCalls).toEqual([COMMIT_A]);
  });

  test("first run: the server's branch beats the chat config's, which beats the project's", async () => {
    await writeProjectConfig({ baseWorkBranch: "develop" });
    const { repoContextGit, orchestrator } = setup();
    repoContextGit.branchCommits.set("release", COMMIT_A);
    repoContextGit.branchCommits.set("feat/a", COMMIT_B);
    const pinBaseCommit = vi.fn((pin: { baseCommit: string }) =>
      Promise.resolve(pin.baseCommit),
    );
    const chatRepo: RepoConfig = { ...CHAT_REPO, baseBranch: "release" };

    await orchestrator.launch({
      ...buildLaunchInput(),
      repo: chatRepo,
      repoContext: { write: true, baseCommit: null, pinBaseCommit },
    });
    await orchestrator.launch({
      ...buildLaunchInput(),
      repo: chatRepo,
      baseWorkBranch: "feat/a",
      repoContext: { write: true, baseCommit: null, pinBaseCommit },
    });

    expect(repoContextGit.resolveCalls).toEqual(["release", "feat/a"]);
    expect(repoContextGit.checkoutBranches).toEqual(["release", "feat/a"]);
  });

  test("a follow-up checks out the continued branch at its reported commit and reads back what was pushed against it", async () => {
    const { repoContextGit, orchestrator } = setup();
    repoContextGit.pushedBranch = {
      workBranch: "feat/b",
      headCommit: COMMIT_B,
    };

    const env = await orchestrator.launch({
      ...buildLaunchInput(),
      repo: CHAT_REPO,
      baseWorkBranch: "feat/a",
      repoContext: {
        write: true,
        baseCommit: COMMIT_A,
        pinBaseCommit: () => Promise.reject(new Error("must not repin")),
      },
    });

    expect(repoContextGit.resolveCalls).toEqual([]);
    expect(repoContextGit.checkoutCalls).toEqual([COMMIT_A]);
    expect(repoContextGit.checkoutBranches).toEqual(["feat/a"]);
    expect(await env.readPushedChatBranch?.()).toEqual({
      workBranch: "feat/b",
      headCommit: COMMIT_B,
    });
    expect(repoContextGit.readPushedCalls).toEqual([{ baseBranch: "feat/a" }]);
  });

  test("a missing pinned commit fails with REPO_CONTEXT_COMMIT_UNAVAILABLE before the container starts", async () => {
    const { log, repoContextGit, orchestrator } = setup();
    repoContextGit.missingCommits.add(COMMIT_A);
    const pinBaseCommit = vi.fn(() => Promise.resolve(COMMIT_B));

    const error = await rejectionOf(
      orchestrator.launch({
        ...buildLaunchInput(),
        repo: CHAT_REPO,
        repoContext: { write: true, baseCommit: COMMIT_A, pinBaseCommit },
      }),
    );

    expect(pinBaseCommit).not.toHaveBeenCalled();
    expect(log).not.toContain("launchDevcontainer");
    expect(buildTaskRunFailurePayload(error as Error).errorJson.code).toBe(
      "REPO_CONTEXT_COMMIT_UNAVAILABLE",
    );
  });

  test("opens no git credential relay with gitCredentials none", async () => {
    const { log, deps, repoContextGit, orchestrator } = setup();
    repoContextGit.branchCommits.set("main", COMMIT_A);

    await orchestrator.launch({
      ...buildLaunchInput(),
      repo: CHAT_REPO,
      repoContext: {
        write: true,
        baseCommit: null,
        pinBaseCommit: (pin) => Promise.resolve(pin.baseCommit),
      },
    });

    expect(log).not.toContain("openGitCredentialRelay");
    expect(deps.gitCredentialRelay.openInputs).toEqual([]);
  });
});

describe("named conversation environments", () => {
  const { setup, initRepo, gitCommand, commitFile } = environmentLaunchFixture(
    () => {},
  );

  test("first conversation with a named environment pins the default branch", async () => {
    await initRepo();
    const pinned = await commitFile("default base");
    const { orchestrator, input, deps } = setup();
    const contextGit = new GitCliRepoContext();
    deps.repoContextGit.resolveRemoteBranchCommit = ({ branch }) => {
      expect(branch).toBe("main");
      return Promise.resolve(pinned);
    };
    deps.repoContextGit.checkoutCommit = (checkout) =>
      contextGit.checkoutCommit(checkout);
    const pinBaseCommit = vi.fn((pin: { baseCommit: string }) =>
      Promise.resolve(pin.baseCommit),
    );
    const launched = await orchestrator.launch({
      ...input,
      repo: CHAT_REPO,
      environment: namedEnvironment({
        runtime: { kind: "managed", id: "bun1" },
      }),
      repoContext: { write: true, baseCommit: null, pinBaseCommit },
    });
    expect(pinBaseCommit).toHaveBeenCalledWith({
      baseCommit: pinned,
      baseBranch: "main",
    });
    expect(launched.resolvedEnvironment.runtime).toEqual({
      kind: "managed",
      id: "bun1",
    });
    expect((await gitCommand("rev-parse", "HEAD")).trim()).toBe(pinned);
  });

  test("a continuation whose environment was deleted fails rather than reading a committed file", async () => {
    const pinned = await initRepo(
      '{"runtime":{"managed":"bun1"}}',
      ".scarn/environments/local.jsonc",
    );
    const { orchestrator, input, deps } = setup();
    const contextGit = new GitCliRepoContext();
    deps.repoContextGit.checkoutCommit = (checkout) =>
      contextGit.checkoutCommit(checkout);
    const error = await rejectionOf(
      orchestrator.launch({
        ...input,
        environment: { kind: "named", name: "local", notFound: true },
        repoContext: {
          write: true,
          baseCommit: pinned,
          pinBaseCommit: () => {
            throw new Error("must not repin");
          },
        },
      }),
    );
    expect(error).toBeInstanceOf(EnvironmentNotFoundError);
    expect(deps.devcontainerLauncher.launchInputs).toEqual([]);
  });
});

/**
 * Unit tests for `buildWorkBranchName`: the work-branch naming, including the
 * configurable `branchPrefix` (from the repo's `.scarn/scarn.jsonc`) and
 * its default/fallback behavior; and for the paths `buildCommitAndPushWorkBranch`
 * keeps out of the commit.
 */
import { describe, expect, test } from "bun:test";
import {
  buildCommitAndPushWorkBranch,
  buildWorkBranchName,
  checkoutBaseBranch,
  WORK_BRANCH_EXCLUDE_PATHS,
} from "../../../../src/work/task-run/infra/work-branch-manager";
import {
  MANAGED_DEVCONTAINERS_DIR,
  MANAGED_RUNTIME_INSTALL_ARTIFACT_PATHS,
} from "../../../../src/runtime/runtime-service/domain/managed-runtimes";
import {
  FakeGitCommitPushService,
  FakeSubmoduleService,
} from "./helpers/orchestrator-launch-fakes";

const TASK_ID = "0192f000-0000-7000-8000-000000000000";

describe("buildWorkBranchName", () => {
  test("defaults to the scarn prefix when branchPrefix is undefined", () => {
    expect(
      buildWorkBranchName({
        stepKey: "build",
        taskRunId: TASK_ID,
      }),
    ).toBe(`scarn/build-${TASK_ID}`);
  });

  test("defaults to the scarn prefix when branchPrefix is null", () => {
    expect(
      buildWorkBranchName({
        stepKey: "build",
        taskRunId: TASK_ID,
        branchPrefix: null,
      }),
    ).toBe(`scarn/build-${TASK_ID}`);
  });

  test("uses a valid custom prefix", () => {
    expect(
      buildWorkBranchName({
        stepKey: "build",
        taskRunId: TASK_ID,
        branchPrefix: "myteam",
      }),
    ).toBe(`myteam/build-${TASK_ID}`);
  });

  test("sanitizes the step key", () => {
    expect(
      buildWorkBranchName({
        stepKey: "build code",
        taskRunId: TASK_ID,
      }),
    ).toBe(`scarn/build-code-${TASK_ID}`);
  });

  test("sanitizes a custom prefix (spaces, unsafe chars, leading dash)", () => {
    expect(
      buildWorkBranchName({
        stepKey: "build",
        taskRunId: TASK_ID,
        branchPrefix: " -my team~ ",
      }),
    ).toBe(`my-team/build-${TASK_ID}`);
  });

  test("falls back to scarn when the prefix is only whitespace", () => {
    expect(
      buildWorkBranchName({
        stepKey: "build",
        taskRunId: TASK_ID,
        branchPrefix: "   ",
      }),
    ).toBe(`scarn/build-${TASK_ID}`);
  });

  test("falls back to scarn when the prefix sanitizes to empty", () => {
    // "--" strips to empty -> sanitizer placeholder -> default prefix.
    expect(
      buildWorkBranchName({
        stepKey: "build",
        taskRunId: TASK_ID,
        branchPrefix: "--",
      }),
    ).toBe(`scarn/build-${TASK_ID}`);
  });

  test("honors a literal 'step' prefix (not treated as invalid)", () => {
    expect(
      buildWorkBranchName({
        stepKey: "build",
        taskRunId: TASK_ID,
        branchPrefix: "step",
      }),
    ).toBe(`step/build-${TASK_ID}`);
  });
});

describe("buildCommitAndPushWorkBranch exclude paths", () => {
  async function commitExcludePaths(
    extraExcludePaths?: readonly string[],
  ): Promise<readonly string[] | undefined> {
    const commitPush = new FakeGitCommitPushService();
    await buildCommitAndPushWorkBranch({
      gitCommitPushService: commitPush,
      submoduleService: new FakeSubmoduleService(),
      workspacePath: "/workspace",
      workBranch: "scarn/build-1",
      taskRunId: TASK_ID,
      extraExcludePaths,
    })({ result: {} });
    return commitPush.commitAllExcludePaths[0];
  }

  test("still excludes exactly the default runtime files when no extra path is given", async () => {
    expect(await commitExcludePaths()).toEqual([...WORK_BRANCH_EXCLUDE_PATHS]);
  });

  test("excludes a custom devcontainer config path alongside the defaults", async () => {
    expect(
      await commitExcludePaths([".devcontainer/alt/devcontainer.json"]),
    ).toEqual([
      ...WORK_BRANCH_EXCLUDE_PATHS,
      ".devcontainer/alt/devcontainer.json",
    ]);
  });

  test("excludes a root-level devcontainer.json", async () => {
    expect(await commitExcludePaths(["devcontainer.json"])).toContain(
      "devcontainer.json",
    );
  });

  test("never commits the agent's grant request", async () => {
    expect(await commitExcludePaths()).toContain(".scarn/grant-request.json");
  });

  test("never commits the plugin's run cache", async () => {
    expect(await commitExcludePaths()).toContain(".scarn/cache");
  });

  test("always excludes the managed devcontainers directory", async () => {
    expect(WORK_BRANCH_EXCLUDE_PATHS).toContain(MANAGED_DEVCONTAINERS_DIR);
    expect(await commitExcludePaths()).toContain(
      ".scarn/managed-devcontainers",
    );
  });

  test("excludes a managed config and the install artifacts alongside the defaults, each once", async () => {
    const excluded = await commitExcludePaths([
      ".scarn/managed-devcontainers/bun1/devcontainer.json",
      ...MANAGED_RUNTIME_INSTALL_ARTIFACT_PATHS,
    ]);

    expect(excluded).toEqual([
      ...WORK_BRANCH_EXCLUDE_PATHS,
      ".scarn/managed-devcontainers/bun1/devcontainer.json",
      ".scarn/pipeline-builder/node_modules",
      ".scarn/pipeline-builder/bun.lock",
      ".scarn/pipeline-builder/package-lock.json",
    ]);
    expect(new Set(excluded).size).toBe(excluded?.length ?? -1);
  });

  test("does not pass the managed directory twice when it is also the extra path", async () => {
    const excluded = await commitExcludePaths([MANAGED_DEVCONTAINERS_DIR]);

    expect(excluded).toEqual([...WORK_BRANCH_EXCLUDE_PATHS]);
  });

  test("does not pass the canonical config twice when it is also the extra path", async () => {
    const excluded = await commitExcludePaths([
      ".devcontainer/devcontainer.json",
    ]);

    expect(excluded).toEqual([...WORK_BRANCH_EXCLUDE_PATHS]);
    expect(
      excluded?.filter((entry) => entry === ".devcontainer/devcontainer.json"),
    ).toHaveLength(1);
  });
});

describe("checkoutBaseBranch", () => {
  test("checks out a configured base and returns it", async () => {
    const commitPush = new FakeGitCommitPushService();

    const base = await checkoutBaseBranch({
      gitCommitPushService: commitPush,
      workspacePath: "/workspace",
      resolvedBranch: "main",
      baseWorkBranch: "scarn/prev-step",
    });

    expect(base).toBe("scarn/prev-step");
    expect(commitPush.checkoutBaseCalls).toEqual(["scarn/prev-step"]);
    expect(commitPush.createBranchCalls).toEqual([]);
  });

  test("with no base, checks nothing out and returns the resolved clone branch", async () => {
    const commitPush = new FakeGitCommitPushService();

    const base = await checkoutBaseBranch({
      gitCommitPushService: commitPush,
      workspacePath: "/workspace",
      resolvedBranch: "main",
      baseWorkBranch: null,
    });

    expect(base).toBe("main");
    expect(commitPush.checkoutBaseCalls).toEqual([]);
  });
});

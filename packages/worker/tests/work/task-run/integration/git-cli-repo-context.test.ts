/**
 * {@link GitCliRepoContext} against real temp repos: a bare remote, a seed
 * clone that publishes commits, and a fresh workspace clone per test.
 */
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import {
  afterAll,
  afterEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { RepoContextCommitUnavailableError } from "../../../../src/work/task-run/application/repo-context-commit-unavailable-error";
import { GitCliRepoContext } from "../../../../src/work/task-run/infra/git-cli-repo-context";
import {
  git,
  GitFixtureTemplate,
  writeRepoFile,
} from "../../../runtime/runtime-service/unit/git-test-fixtures";
import { rejectionOf } from "../unit/helpers/orchestrator-launch-fakes";

setDefaultTimeout(15_000);

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

/**
 * An empty bare `remote.git` and its `seed` clone with a local identity. The
 * seed's `origin` points into the template, so {@link setupFixture} repoints
 * it at the copy.
 */
const template = new GitFixtureTemplate("git-repo-context", async (dir) => {
  const remote = path.join(dir, "remote.git");
  const seed = path.join(dir, "seed");
  await mkdir(remote, { recursive: true });
  await git(remote, ["init", "--bare", "-b", "main"]);
  await git(dir, ["clone", remote, seed]);
  await git(seed, ["config", "user.email", "seed@scarn.io"]);
  await git(seed, ["config", "user.name", "Seed"]);
});

afterAll(() => template.dispose());

async function setupFixture() {
  const root = await template.copy();
  roots.push(root);
  const remote = path.join(root, "remote.git");
  const seed = path.join(root, "seed");
  const workspace = path.join(root, "workspace");
  await git(seed, ["remote", "set-url", "origin", remote]);

  async function commitOn(branch: string, label: string): Promise<string> {
    await git(seed, ["checkout", "-B", branch]);
    await writeRepoFile(seed, `${label}.txt`, `${label}\n`);
    await git(seed, ["add", "-A"]);
    await git(seed, ["commit", "--no-gpg-sign", "-m", label]);
    await git(seed, ["push", "--force", "origin", branch]);
    return git(seed, ["rev-parse", "HEAD"]);
  }

  async function cloneWorkspace(): Promise<void> {
    await git(root, ["clone", "--no-tags", remote, workspace]);
  }

  return { root, remote, seed, workspace, commitOn, cloneWorkspace };
}

describe("GitCliRepoContext", () => {
  const repoContext = new GitCliRepoContext();

  test("resolves a remote branch to its full commit", async () => {
    const fx = await setupFixture();
    await fx.commitOn("main", "one");
    const developCommit = await fx.commitOn("develop", "two");
    await fx.cloneWorkspace();

    const resolved = await repoContext.resolveRemoteBranchCommit({
      workspacePath: fx.workspace,
      branch: "develop",
    });

    expect(resolved).toBe(developCommit);
    expect(resolved).toMatch(/^[0-9a-f]{40}$/u);
  });

  test("checks out the base as a local branch at the pinned commit after the branch moved", async () => {
    const fx = await setupFixture();
    const commitA = await fx.commitOn("main", "a");
    await fx.commitOn("main", "b");
    await fx.cloneWorkspace();

    await repoContext.checkoutCommit({
      workspacePath: fx.workspace,
      commit: commitA,
      branch: "main",
    });

    expect(await git(fx.workspace, ["rev-parse", "HEAD"])).toBe(commitA);
    expect(await git(fx.workspace, ["branch", "--show-current"])).toBe("main");
    expect(
      await git(fx.workspace, ["rev-parse", "--abbrev-ref", "main@{upstream}"]),
    ).toBe("origin/main");
  });

  test("checks out a continued branch the clone lacks, tracking its remote", async () => {
    const fx = await setupFixture();
    await fx.commitOn("main", "base");
    await fx.cloneWorkspace();
    const featureCommit = await fx.commitOn("feat/a", "feature");

    await repoContext.checkoutCommit({
      workspacePath: fx.workspace,
      commit: featureCommit,
      branch: "feat/a",
    });

    expect(await git(fx.workspace, ["branch", "--show-current"])).toBe(
      "feat/a",
    );
    expect(await git(fx.workspace, ["rev-parse", "HEAD"])).toBe(featureCommit);
    expect(
      await git(fx.workspace, [
        "rev-parse",
        "--abbrev-ref",
        "feat/a@{upstream}",
      ]),
    ).toBe("origin/feat/a");
  });

  test("a base branch missing on the remote is checked out without an upstream", async () => {
    const fx = await setupFixture();
    const commit = await fx.commitOn("main", "base");
    await fx.cloneWorkspace();

    await repoContext.checkoutCommit({
      workspacePath: fx.workspace,
      commit,
      branch: "local-only",
    });

    expect(await git(fx.workspace, ["branch", "--show-current"])).toBe(
      "local-only",
    );
  });

  test("fetches a pinned commit the clone does not have", async () => {
    const fx = await setupFixture();
    await fx.commitOn("main", "base");
    await fx.cloneWorkspace();
    const later = await fx.commitOn("feature", "later");

    await repoContext.checkoutCommit({
      workspacePath: fx.workspace,
      commit: later,
      branch: "main",
    });

    expect(await git(fx.workspace, ["rev-parse", "HEAD"])).toBe(later);
  });

  test("a commit gone from the remote fails as unavailable", async () => {
    const fx = await setupFixture();
    await fx.commitOn("main", "base");
    await fx.cloneWorkspace();
    const missing = "0123456789abcdef0123456789abcdef01234567";

    const error = await rejectionOf(
      repoContext.checkoutCommit({
        workspacePath: fx.workspace,
        commit: missing,
        branch: "main",
      }),
    );

    expect(error).toBeInstanceOf(RepoContextCommitUnavailableError);
    expect((error as Error).message).toContain(missing);
  });

  describe("readPushedBranch", () => {
    async function workspaceOnMain() {
      const fx = await setupFixture();
      const base = await fx.commitOn("main", "base");
      await fx.cloneWorkspace();
      await git(fx.workspace, ["config", "user.email", "agent@scarn.io"]);
      await git(fx.workspace, ["config", "user.name", "Agent"]);
      await repoContext.checkoutCommit({
        workspacePath: fx.workspace,
        commit: base,
        branch: "main",
      });
      const commit = async (label: string) => {
        await writeRepoFile(fx.workspace, `${label}.txt`, `${label}\n`);
        await git(fx.workspace, ["add", "-A"]);
        await git(fx.workspace, ["commit", "--no-gpg-sign", "-m", label]);
        return git(fx.workspace, ["rev-parse", "HEAD"]);
      };
      return { ...fx, commit };
    }
    const read = (workspacePath: string) =>
      repoContext.readPushedBranch({ workspacePath, baseBranch: "main" });

    test("reports a pushed feature branch at HEAD", async () => {
      const fx = await workspaceOnMain();
      await git(fx.workspace, ["checkout", "-b", "feat/a"]);
      const head = await fx.commit("change");
      await git(fx.workspace, ["push", "origin", "feat/a"]);

      expect(await read(fx.workspace)).toEqual({
        workBranch: "feat/a",
        headCommit: head,
      });
    });

    test("reports nothing on the base branch, even pushed", async () => {
      const fx = await workspaceOnMain();
      await fx.commit("on-main");
      await git(fx.workspace, ["push", "origin", "main"]);

      expect(await read(fx.workspace)).toBeNull();
    });

    test("reports nothing for a branch never pushed or pushed behind HEAD", async () => {
      const fx = await workspaceOnMain();
      await git(fx.workspace, ["checkout", "-b", "feat/b"]);
      await fx.commit("one");
      expect(await read(fx.workspace)).toBeNull();
      await git(fx.workspace, ["push", "origin", "feat/b"]);
      await fx.commit("two");
      expect(await read(fx.workspace)).toBeNull();
    });

    test("reports nothing when HEAD is detached", async () => {
      const fx = await workspaceOnMain();
      await git(fx.workspace, ["checkout", "--detach", "HEAD"]);
      expect(await read(fx.workspace)).toBeNull();
    });
  });
});

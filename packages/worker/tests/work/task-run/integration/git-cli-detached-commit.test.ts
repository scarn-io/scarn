/**
 * {@link GitCliRepoContext.checkoutDetachedCommit} against real temp repos: a
 * bare remote whose commits are on a branch, only under `refs/pull/*`, on no
 * ref at all or missing, cloned both plainly and from the mirror cache.
 */
import { rm } from "node:fs/promises";
import path from "node:path";
import {
  afterAll,
  afterEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { GitCliCloneService } from "../../../../src/runtime/runtime-service/infra/git-cli-clone-service";
import { GitCommandError } from "../../../../src/runtime/runtime-service/infra/git-failure";
import {
  runGit,
  type GitRunner,
} from "../../../../src/runtime/runtime-service/infra/run-git";
import { CommitNotFoundError } from "../../../../src/work/task-run/application/commit-not-found-error";
import { GitCliRepoContext } from "../../../../src/work/task-run/infra/git-cli-repo-context";
import {
  disposeMirrorFixtureTemplate,
  setupCachedCloneFixture,
} from "../../../runtime/runtime-service/unit/cached-git-clone-fixtures";
import { git } from "../../../runtime/runtime-service/unit/git-test-fixtures";
import { rejectionOf } from "../unit/helpers/orchestrator-launch-fakes";

setDefaultTimeout(15_000);

const MISSING = "0123456789abcdef0123456789abcdef01234567";
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

afterAll(() => disposeMirrorFixtureTemplate());

async function setup(clone: "plain" | "mirror") {
  const fx = await setupCachedCloneFixture();
  roots.push(fx.root);
  const service = clone === "plain" ? new GitCliCloneService() : fx.service;
  return {
    ...fx,
    cloneWorkspace: async () => {
      await service.cloneRepository({
        gitUrl: fx.remote,
        workspacePath: fx.workspacePath,
      });
      expect(fx.fallback.calls).toEqual([]);
    },
  };
}

function refs(repo: string): Promise<string> {
  return git(repo, ["for-each-ref", "--format=%(refname) %(objectname)"]);
}

async function expectDetachedAt(workspace: string, commit: string) {
  expect(await git(workspace, ["rev-parse", "HEAD"])).toBe(commit);
  expect(await git(workspace, ["branch", "--show-current"])).toBe("");
}

describe.each(["plain", "mirror"] as const)(
  "checkoutDetachedCommit in a %s clone",
  (clone) => {
    const repoContext = new GitCliRepoContext();

    test("checks out an older commit of a branch, moving no branch and pushing nothing", async () => {
      const fx = await setup(clone);
      const older = await fx.commit("older");
      await fx.commit("newer");
      await git(fx.seed, ["push", "origin", "main"]);
      await fx.cloneWorkspace();
      const localRefs = await refs(fx.workspacePath);
      const remoteRefs = await refs(fx.remote);

      await repoContext.checkoutDetachedCommit({
        workspacePath: fx.workspacePath,
        commit: older,
      });

      await expectDetachedAt(fx.workspacePath, older);
      expect(await refs(fx.workspacePath)).toBe(localRefs);
      expect(await refs(fx.remote)).toBe(remoteRefs);
    });

    test("fetches a commit that is only under refs/pull", async () => {
      const fx = await setup(clone);
      const pull = await fx.commit("pull");
      await git(fx.seed, ["push", "origin", "HEAD:refs/pull/1/head"]);
      await fx.cloneWorkspace();
      const localRefs = await refs(fx.workspacePath);

      await repoContext.checkoutDetachedCommit({
        workspacePath: fx.workspacePath,
        commit: pull,
      });

      await expectDetachedAt(fx.workspacePath, pull);
      expect(await refs(fx.workspacePath)).toBe(localRefs);
    });

    test("fetches a commit no ref reaches when the remote serves it", async () => {
      const fx = await setup(clone);
      await git(fx.remote, ["config", "uploadpack.allowAnySHA1InWant", "true"]);
      await fx.cloneWorkspace();
      const orphan = await fx.commit("orphan");
      await git(fx.seed, ["push", "origin", "HEAD:refs/heads/temporary"]);
      await git(fx.seed, ["push", "origin", ":refs/heads/temporary"]);

      await repoContext.checkoutDetachedCommit({
        workspacePath: fx.workspacePath,
        commit: orphan,
      });

      await expectDetachedAt(fx.workspacePath, orphan);
    });

    test("a commit the remote doesn't have is CommitNotFound", async () => {
      const fx = await setup(clone);
      await fx.cloneWorkspace();

      const error = await rejectionOf(
        repoContext.checkoutDetachedCommit({
          workspacePath: fx.workspacePath,
          commit: MISSING,
        }),
      );

      expect(error).toBeInstanceOf(CommitNotFoundError);
      expect((error as CommitNotFoundError).commit).toBe(MISSING);
    });
  },
);

describe("checkoutDetachedCommit failures", () => {
  test.each(["0", "1", "2"])(
    "a missing commit is CommitNotFound over protocol v%s",
    async (version) => {
      const fx = await setup("plain");
      await fx.cloneWorkspace();
      await git(fx.workspacePath, ["config", "protocol.version", version]);

      expect(
        await rejectionOf(
          new GitCliRepoContext().checkoutDetachedCommit({
            workspacePath: fx.workspacePath,
            commit: MISSING,
          }),
        ),
      ).toBeInstanceOf(CommitNotFoundError);
    },
  );

  test.each([
    { name: "a remote that is gone", url: "gone.git" },
    { name: "a refused connection", url: "http://127.0.0.1:1/repo.git" },
  ])("$name keeps git's own error", async ({ url }) => {
    const fx = await setup("plain");
    await fx.cloneWorkspace();
    await git(fx.workspacePath, [
      "remote",
      "set-url",
      "origin",
      url.startsWith("http") ? url : path.join(fx.root, url),
    ]);

    expect(
      await rejectionOf(
        new GitCliRepoContext().checkoutDetachedCommit({
          workspacePath: fx.workspacePath,
          commit: MISSING,
        }),
      ),
    ).toBeInstanceOf(GitCommandError);
  });

  test("a failed checkout of a fetched commit keeps git's own error", async () => {
    const fx = await setup("plain");
    await fx.cloneWorkspace();
    const head = await git(fx.workspacePath, ["rev-parse", "HEAD"]);
    const failure = new GitCommandError(
      "checkout",
      "fatal: unable to write new index file",
      128,
    );
    const failingCheckout: GitRunner = (args, options) =>
      args.includes("checkout")
        ? Promise.reject(failure)
        : runGit(args, options);

    expect(
      await rejectionOf(
        new GitCliRepoContext(failingCheckout).checkoutDetachedCommit({
          workspacePath: fx.workspacePath,
          commit: head,
        }),
      ),
    ).toBe(failure);
  });
});

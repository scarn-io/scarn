/**
 * Fixture for git-cli-commit-push-service.test.ts, split out to keep that file
 * under this repo's 400-line limit: a bare `remote.git` with one commit on
 * `main` and a `workspace` clone with a local identity (so raw `git commit`
 * calls in test setup work in CI), copied per test from a template built once
 * per file.
 */
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import {
  git,
  GitFixtureTemplate,
  writeRepoFile,
} from "../unit/git-test-fixtures";

const template = new GitFixtureTemplate("git-commit-push", async (dir) => {
  const remote = path.join(dir, "remote.git");
  await mkdir(remote, { recursive: true });
  await git(remote, ["init", "--bare", "-b", "main"]);

  const seed = path.join(dir, "seed");
  await git(dir, ["clone", remote, seed]);
  await git(seed, ["config", "user.email", "seed@scarn.io"]);
  await git(seed, ["config", "user.name", "Seed"]);
  await writeRepoFile(seed, "README.md", "hello\n");
  await git(seed, ["add", "-A"]);
  await git(seed, ["commit", "--no-gpg-sign", "-m", "init"]);
  await git(seed, ["push", "origin", "main"]);
  await rm(seed, { recursive: true, force: true });

  const workspace = path.join(dir, "workspace");
  await git(dir, ["clone", remote, workspace]);
  await git(workspace, ["config", "user.email", "workspace@scarn.io"]);
  await git(workspace, ["config", "user.name", "Workspace"]);
});

/** Removes the shared template; call from the importing file's `afterAll`. */
export function disposeCommitPushFixtureTemplate(): Promise<void> {
  return template.dispose();
}

/**
 * Copies the template into a fresh `root` and repoints the workspace's
 * `origin` (an absolute path into the template) at the copy's remote.
 */
export async function setupFixture() {
  const root = await template.copy();
  const remote = path.join(root, "remote.git");
  const workspace = path.join(root, "workspace");
  await git(workspace, ["remote", "set-url", "origin", remote]);
  return { root, remote, workspace };
}

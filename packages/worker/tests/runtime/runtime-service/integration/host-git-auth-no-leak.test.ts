/**
 * Host git under the `project` credential source: clone, mirror cache and
 * push get the token per command through `GIT_CONFIG_*` env entries only.
 *
 * A fake `git` on `PATH` records every argv, then runs the real git with a
 * global config whose `url.<bare>.insteadOf` sends the run's
 * `https://github.com/acme/app.git` to a local bare repo, so no network is
 * used while the worker still treats the remote as GitHub.
 */
import { execFileSync } from "node:child_process";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createUuidV7 } from "../../../../src/common/contracts/uuid-v7";
import type { IssueTaskRunGitCredential } from "../../../../src/runtime/git-credentials/application/git-credential-source";
import { createHostGitAuth } from "../../../../src/runtime/git-credentials/infra";
import { SubmoduleWriteUnsupportedError } from "../../../../src/runtime/runtime-service/application/submodule-write-unsupported-error";
import { CachedGitCloneService } from "../../../../src/runtime/runtime-service/infra/cached-git-clone-service";
import { GitCliCloneService } from "../../../../src/runtime/runtime-service/infra/git-cli-clone-service";
import { GitCliCommitPushService } from "../../../../src/runtime/runtime-service/infra/git-cli-commit-push-service";
import { GitCliMirrorCache } from "../../../../src/runtime/runtime-service/infra/git-cli-mirror-cache";
import { git, writeRepoFile } from "../unit/git-test-fixtures";

const TOKEN = "ghs_hostGitNoLeakSecret0123456789";
const REPO = "https://github.com/acme/app.git";
const LIB = "https://github.com/acme/lib.git";

let root: string;
let remote: string;
let argvLog: string;
let originalPath: string | undefined;

beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "host-git-auth-"));
  remote = path.join(root, "remote.git");
  argvLog = path.join(root, "argv.log");
  await git(root, ["init", "--bare", "-b", "main", remote]);
  const seed = path.join(root, "seed");
  await git(root, ["clone", remote, seed]);
  await git(seed, ["config", "user.email", "seed@scarn.io"]);
  await git(seed, ["config", "user.name", "Seed"]);
  await writeRepoFile(seed, "README.md", "hello\n");
  await git(seed, ["add", "-A"]);
  await git(seed, ["commit", "--no-gpg-sign", "-m", "init"]);
  await git(seed, ["push", "origin", "main"]);

  const globalConfig = path.join(root, "gitconfig");
  await writeFile(globalConfig, `[url "${remote}"]\n\tinsteadOf = ${REPO}\n`);
  const realGit = execFileSync("which", ["git"]).toString().trim();
  const bin = path.join(root, "bin");
  await mkdir(bin);
  const wrapper = path.join(bin, "git");
  await writeFile(
    wrapper,
    [
      "#!/bin/sh",
      `printf '%s\\n' "$*" >> '${argvLog}'`,
      `GIT_CONFIG_GLOBAL='${globalConfig}' exec '${realGit}' "$@"`,
      "",
    ].join("\n"),
  );
  await chmod(wrapper, 0o755);
  originalPath = process.env["PATH"];
  process.env["PATH"] = `${bin}${path.delimiter}${originalPath ?? ""}`;
});

afterAll(async () => {
  process.env["PATH"] = originalPath;
  await rm(root, { recursive: true, force: true });
});

function projectAuth() {
  const calls: Parameters<IssueTaskRunGitCredential>[0][] = [];
  const issue: IssueTaskRunGitCredential = (input) => {
    calls.push(input);
    return Promise.resolve({
      ok: true,
      credential: {
        username: "x-access-token",
        password: TOKEN,
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    });
  };
  const auth = createHostGitAuth({
    setting: "project",
    runContext: {
      taskRunId: createUuidV7(),
      claimToken: "claim-token",
      repoGitUrl: REPO,
      appCovered: true,
      issueGitCredential: issue,
    },
  });
  return { auth, calls };
}

const SECRET_FORMS = [
  TOKEN,
  Buffer.from(`x-access-token:${TOKEN}`).toString("base64"),
];

async function filesContainingSecret(dir: string): Promise<string[]> {
  const hits: string[] = [];
  for (const entry of await readdir(dir, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    const content = await readFile(file);
    if (SECRET_FORMS.some((secret) => content.includes(secret))) {
      hits.push(file);
    }
  }
  return hits;
}

async function argvContainsSecret(): Promise<boolean> {
  const log = await readFile(argvLog, "utf8");
  return SECRET_FORMS.some((secret) => log.includes(secret));
}

describe("host git with project tokens", () => {
  test("clone through the mirror cache and push write the token nowhere", async () => {
    const { auth, calls } = projectAuth();
    const cacheDir = path.join(root, "cache");
    const workspacePath = path.join(root, "workspace");
    const cloneService = new CachedGitCloneService({
      cache: new GitCliMirrorCache({ cacheDir }),
      fallback: new GitCliCloneService(),
    });

    const result = await cloneService.cloneRepository({
      gitUrl: REPO,
      workspacePath,
      auth,
    });
    expect(result.resolvedBranch).toBe("main");
    expect(calls.map((call) => call.access)).toEqual(["read"]);

    const pushService = new GitCliCommitPushService();
    await pushService.createBranch({ workspacePath, branchName: "scarn/x" });
    await writeRepoFile(workspacePath, "change.txt", "agent work\n");
    await pushService.commitAll({
      workspacePath,
      message: "work",
      excludePaths: [],
    });
    await pushService.push({ workspacePath, branchName: "scarn/x", auth });

    expect(calls.map((call) => call.access)).toEqual(["read", "write"]);
    expect(await git(remote, ["branch", "--list", "scarn/x"])).toContain(
      "scarn/x",
    );
    expect(await git(workspacePath, ["remote", "get-url", "origin"])).toBe(
      REPO,
    );
    expect(await filesContainingSecret(workspacePath)).toEqual([]);
    expect(await filesContainingSecret(cacheDir)).toEqual([]);
    expect(await filesContainingSecret(remote)).toEqual([]);
    expect(await argvContainsSecret()).toBe(false);
  });

  test("a plain clone writes the token nowhere", async () => {
    const { auth, calls } = projectAuth();
    const workspacePath = path.join(root, "plain-workspace");

    await new GitCliCloneService().cloneRepository({
      gitUrl: REPO,
      workspacePath,
      auth,
    });

    expect(calls.map((call) => call.access)).toEqual(["read"]);
    expect(await filesContainingSecret(workspacePath)).toEqual([]);
    expect(await argvContainsSecret()).toBe(false);
  });

  test("a covered submodule's branch is refused before any push", async () => {
    const { auth } = projectAuth();
    const workspacePath = path.join(root, "submodule-workspace");
    const subPath = path.join(workspacePath, "libs", "lib");
    await mkdir(subPath, { recursive: true });
    await git(subPath, ["init", "-b", "main"]);
    await git(subPath, ["remote", "add", "origin", LIB]);
    const pushesBefore = (await readFile(argvLog, "utf8"))
      .split("\n")
      .filter((line) => line.includes(" push ")).length;

    const attempt = new GitCliCommitPushService().pushSubmodule({
      workspacePath,
      submodulePath: "libs/lib",
      branchName: "scarn/x",
      auth,
    });

    await expect(attempt).rejects.toBeInstanceOf(
      SubmoduleWriteUnsupportedError,
    );
    await expect(attempt).rejects.toThrow(
      /Submodule "libs\/lib".*isn't supported with the project's GitHub App yet.*issues\//,
    );
    await attempt.catch(() => undefined);
    const pushesAfter = (await readFile(argvLog, "utf8"))
      .split("\n")
      .filter((line) => line.includes(" push ")).length;
    expect(pushesAfter).toBe(pushesBefore);
  });
});

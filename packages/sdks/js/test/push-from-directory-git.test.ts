import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pushFromDirectory } from "../src/push/push-from-directory";
import { readGitInfo } from "../src/push/read-git-info";
import {
  BASE_URL,
  makeMockFetch,
  PIPELINE_DOCUMENT,
  STEP_A_JS,
  type CapturedRequest,
  viaGlobalFetch,
} from "./push-from-directory-fixtures";
import { isWrite } from "./push-from-directory-validate-mock";

const AUTOMATION_DOCUMENT = {
  kind: "automation",
  schemaVersion: 1,
  key: "wayfinder",
  title: "wayfinder",
  scope: "workItem",
  rules: [],
};

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

const writes = (captured: readonly CapturedRequest[]) =>
  captured.filter((r) => isWrite(r) && !r.url.endsWith("/connectors"));

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();

describe("pushFromDirectory sends the git commit and branch", () => {
  const previousFetch = globalThis.fetch;
  let dir: string;
  const captured: CapturedRequest[] = [];

  beforeEach(() => {
    captured.length = 0;
    dir = mkdtempSync(join(tmpdir(), "scarn-pfd-git-"));
    writeFileSync(join(dir, "steps.js"), STEP_A_JS);
    writeFileSync(
      join(dir, "triage.json"),
      JSON.stringify(PIPELINE_DOCUMENT("triage", "Triage")),
    );
    writeFileSync(
      join(dir, "wayfinder.json"),
      JSON.stringify(AUTOMATION_DOCUMENT),
    );
    globalThis.fetch = makeMockFetch(captured);
  });

  afterEach(() => {
    globalThis.fetch = previousFetch;
    rmSync(dir, { recursive: true, force: true });
  });

  const push = (gitInfo?: { commit?: string; branch?: string }) =>
    pushFromDirectory(dir, {
      baseUrl: BASE_URL,
      projectId: "proj-git",
      fetch: viaGlobalFetch,
      log: () => undefined,
      ...(gitInfo ? { git: gitInfo } : {}),
    });

  test("with every step upsert, pipeline publish and automation publish", async () => {
    await push({ commit: COMMIT, branch: "main" });

    const sent = writes(captured);
    expect(sent.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
      "PUT /api/step-definitions",
      "POST /api/pipeline-definitions",
      "PUT /api/projects/proj-git/automations/wayfinder",
    ]);
    for (const request of sent) {
      expect(request.body).toMatchObject({
        gitCommit: COMMIT,
        gitBranch: "main",
      });
    }
  });

  test("omits both outside a git repo", async () => {
    expect(readGitInfo(dir)).toEqual({});

    await push();

    for (const request of writes(captured)) {
      expect(request.body).not.toHaveProperty("gitCommit");
      expect(request.body).not.toHaveProperty("gitBranch");
    }
  });

  test("reads them from the directory's repo, without a branch on a detached HEAD", async () => {
    git(dir, "init", "--quiet", "--initial-branch=feature/push");
    git(
      dir,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "--allow-empty",
      "-m",
      "init",
    );
    const head = git(dir, "rev-parse", "HEAD");

    expect(readGitInfo(dir)).toEqual({ commit: head, branch: "feature/push" });
    await push();
    expect(writes(captured)[0]?.body).toMatchObject({
      gitCommit: head,
      gitBranch: "feature/push",
    });

    git(dir, "checkout", "--quiet", "--detach");
    expect(readGitInfo(dir)).toEqual({ commit: head });
  });
});

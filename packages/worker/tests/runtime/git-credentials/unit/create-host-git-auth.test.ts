/**
 * Unit tests for {@link createHostGitAuth}: which auth a run's host git gets
 * for each `SCARN_GIT_CREDENTIAL_SOURCE` setting, and the `GIT_CONFIG_*`
 * entries a `project` token travels in.
 */
import { execFile } from "node:child_process";
import os from "node:os";
import { promisify } from "node:util";
import { describe, expect, test } from "bun:test";
import { createUuidV7 } from "../../../../src/common/contracts/uuid-v7";
import type {
  GitCredentialSourceSetting,
  IssueTaskRunGitCredential,
} from "../../../../src/runtime/git-credentials/application/git-credential-source";
import { createHostGitAuth } from "../../../../src/runtime/git-credentials/infra";

const execFileAsync = promisify(execFile);
const TOKEN = "ghs_hostGitAuthSecret0123456789";
const REPO = "https://github.com/acme/app.git";

function fakeRoute(covered: readonly string[] = ["acme/app.git"]) {
  const calls: Parameters<IssueTaskRunGitCredential>[0][] = [];
  const issue: IssueTaskRunGitCredential = (input) => {
    calls.push(input);
    if (!covered.includes(input.path)) {
      return Promise.resolve({
        ok: false,
        status: 404,
        code: "GIT_CREDENTIAL_REPO_NOT_COVERED",
      });
    }
    return Promise.resolve({
      ok: true,
      credential: {
        username: "x-access-token",
        password: `${TOKEN}-${input.access}`,
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    });
  };
  return { issue, calls };
}

function authFor(
  setting: GitCredentialSourceSetting,
  options: {
    appCovered?: boolean;
    covered?: readonly string[];
    baseEnv?: Record<string, string>;
  } = {},
) {
  const route = fakeRoute(options.covered);
  const auth = createHostGitAuth({
    setting,
    runContext: {
      taskRunId: createUuidV7(),
      claimToken: "claim-token",
      repoGitUrl: REPO,
      appCovered: options.appCovered ?? true,
      issueGitCredential: route.issue,
    },
    baseEnv: options.baseEnv ?? {},
  });
  return { auth, route };
}

function basic(password: string): string {
  return Buffer.from(`x-access-token:${password}`).toString("base64");
}

describe("createHostGitAuth", () => {
  test("host uses the machine's credentials", () => {
    expect(authFor("host").auth.mode).toBe("none");
  });

  test("auto uses machine credentials when the App doesn't cover the repo", () => {
    expect(authFor("auto", { appCovered: false }).auth.mode).toBe("none");
  });

  test("auto and project use the project's token when the App covers it", () => {
    expect(authFor("auto").auth.mode).toBe("project");
    expect(authFor("project", { appCovered: false }).auth.mode).toBe("project");
  });

  test("a token goes in an empty helper and a URL-scoped extraHeader", async () => {
    const { auth, route } = authFor("project");

    const read = await auth.forCommand(REPO, "read");

    expect(read.via).toBe("project");
    expect(read.env).toEqual({
      GIT_CONFIG_COUNT: "3",
      GIT_CONFIG_KEY_0: "credential.helper",
      GIT_CONFIG_VALUE_0: "",
      GIT_CONFIG_KEY_1: `http.${REPO}.extraHeader`,
      GIT_CONFIG_VALUE_1: "",
      GIT_CONFIG_KEY_2: `http.${REPO}.extraHeader`,
      GIT_CONFIG_VALUE_2: `Authorization: Basic ${basic(`${TOKEN}-read`)}`,
    });
    expect(
      route.calls.map(({ host, path, access }) => ({ host, path, access })),
    ).toEqual([{ host: "github.com", path: "acme/app.git", access: "read" }]);
  });

  test("write asks the route for write", async () => {
    const { auth, route } = authFor("project");

    const write = await auth.forCommand(REPO, "write");

    expect(write.env["GIT_CONFIG_VALUE_2"]).toBe(
      `Authorization: Basic ${basic(`${TOKEN}-write`)}`,
    );
    expect(route.calls.map((call) => call.access)).toEqual(["write"]);
  });

  test("entries are appended after GIT_CONFIG entries the environment already has", async () => {
    const { auth } = authFor("project", {
      baseEnv: { GIT_CONFIG_COUNT: "2" },
    });

    const { env } = await auth.forCommand(REPO, "read");

    expect(env["GIT_CONFIG_COUNT"]).toBe("5");
    expect(env["GIT_CONFIG_KEY_2"]).toBe("credential.helper");
    expect(env["GIT_CONFIG_KEY_0"]).toBeUndefined();
  });

  test("git applies the header to the repo's requests and no other repo's", async () => {
    const { auth } = authFor("project");
    const { env } = await auth.forCommand(REPO, "read");
    const urlmatch = async (url: string) => {
      try {
        const { stdout } = await execFileAsync(
          "git",
          ["config", "--get-urlmatch", "http.extraHeader", url],
          { env: { ...process.env, ...env }, cwd: os.tmpdir() },
        );
        return stdout.trim();
      } catch {
        return null;
      }
    };

    expect(
      await urlmatch(`${REPO}/info/refs?service=git-upload-pack`),
    ).toContain(basic(`${TOKEN}-read`));
    expect(
      await urlmatch("https://github.com/acme/app.git-other/info/refs"),
    ).toBeNull();
    expect(
      await urlmatch("https://github.com/other/repo.git/info/refs"),
    ).toBeNull();
  });

  test("the run's repo without a credential is denied, not handed to machine helpers", async () => {
    const { auth } = authFor("auto", { covered: [] });

    const result = await auth.forCommand(REPO, "read");

    expect(result.via).toBe("denied");
    expect(result.env).toEqual({
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "credential.helper",
      GIT_CONFIG_VALUE_0: "",
    });
  });

  test("another uncovered repo falls back to machine credentials under auto", async () => {
    const { auth } = authFor("auto");

    const result = await auth.forCommand(
      "https://github.com/acme/vendored.git",
      "read",
    );

    expect(result).toEqual({ via: "host", env: {} });
  });

  test("another uncovered repo is denied under project", async () => {
    const { auth } = authFor("project");

    const result = await auth.forCommand(
      "https://github.com/acme/vendored.git",
      "read",
    );

    expect(result.via).toBe("denied");
  });

  test("non-https remotes keep the machine's own setup", async () => {
    const { auth, route } = authFor("project");

    expect(
      await auth.forCommand("git@github.com:acme/app.git", "read"),
    ).toEqual({
      via: "host",
      env: {},
    });
    expect(await auth.forCommand("/srv/git/app.git", "read")).toEqual({
      via: "host",
      env: {},
    });
    expect(route.calls).toEqual([]);
  });
});

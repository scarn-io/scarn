/**
 * Unit tests for {@link ProjectGitCredentialSource} against a fake token
 * route, and for how `selectGitCredentialSourceFactory` picks a source.
 */
import { describe, expect, test } from "bun:test";
import { createUuidV7 } from "../../../../src/common/contracts/uuid-v7";
import type {
  GitCredentialRunContext,
  GitCredentialSource,
  IssueTaskRunGitCredential,
  IssueTaskRunGitCredentialAnswer,
} from "../../../../src/runtime/git-credentials/application/git-credential-source";
import {
  ProjectGitCredentialSource,
  projectGitCredentialSourceFactory,
  REFRESH_BEFORE_EXPIRY_MS,
  selectGitCredentialSourceFactory,
} from "../../../../src/runtime/git-credentials/infra";
import { describeGitCredentialSourceContract } from "../helpers/git-credential-source-contract";

const TOKEN = "ghs_projectRouteSecret0123456789";
const T0 = Date.parse("2026-12-12T10:00:00Z");
const HOUR = 60 * 60 * 1000;
const QUERY = { protocol: "https", host: "github.com", path: "acme/app.git" };

type Call = Parameters<IssueTaskRunGitCredential>[0];

/** A token route that covers `acme/app.git` and `acme/lib.git`. */
function fakeRoute(
  options: {
    answer?: IssueTaskRunGitCredentialAnswer;
    now?: () => number;
  } = {},
) {
  const calls: Call[] = [];
  let minted = 0;
  const issue: IssueTaskRunGitCredential = (input) => {
    calls.push(input);
    if (options.answer !== undefined) {
      return Promise.resolve(options.answer);
    }
    if (!["acme/app.git", "acme/lib.git"].includes(input.path)) {
      return Promise.resolve({
        ok: false,
        status: 404,
        code: "GIT_CREDENTIAL_REPO_NOT_COVERED",
      });
    }
    minted += 1;
    return Promise.resolve({
      ok: true,
      credential: {
        username: "x-access-token",
        password: minted === 1 ? TOKEN : `${TOKEN}-${String(minted)}`,
        expiresAt: new Date((options.now ?? (() => T0))() + HOUR).toISOString(),
      },
    });
  };
  return { issue, calls };
}

function failure(
  status: number,
  code: string,
): { answer: IssueTaskRunGitCredentialAnswer } {
  return { answer: { ok: false, status, code } };
}

function source(
  issue: IssueTaskRunGitCredential,
  options: { access?: "read" | "write"; now?: () => number } = {},
): ProjectGitCredentialSource {
  return new ProjectGitCredentialSource({
    taskRunId: "run-1",
    claimToken: "claim-1",
    access: options.access ?? "read",
    issue,
    now: options.now ?? (() => T0),
  });
}

async function rejection(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected a rejection");
}

describeGitCredentialSourceContract("ProjectGitCredentialSource", {
  mode: "project",
  createSource: () => source(fakeRoute().issue),
  createFailingSource: () =>
    source(fakeRoute(failure(502, "GITHUB_REQUEST_FAILED")).issue),
  coveredQuery: QUERY,
  uncoveredQuery: { ...QUERY, path: "other/repo.git" },
  expected: { username: "x-access-token", password: TOKEN },
});

describe("ProjectGitCredentialSource", () => {
  test("asks the route with the run's claim token, host, path and access", async () => {
    const route = fakeRoute();
    const credential = await source(route.issue, { access: "write" }).get(
      QUERY,
    );

    expect(route.calls).toEqual([
      {
        taskRunId: "run-1",
        claimToken: "claim-1",
        host: "github.com",
        path: "acme/app.git",
        access: "write",
      },
    ]);
    expect(credential).toEqual({
      username: "x-access-token",
      password: TOKEN,
      expiresAt: new Date(T0 + HOUR),
    });
  });

  test("caches per host/path until 5 minutes before expiry", async () => {
    let now = T0;
    const route = fakeRoute({ now: () => now });
    const project = source(route.issue, { now: () => now });

    await project.get(QUERY);
    await project.get(QUERY);
    await project.get({ ...QUERY, path: "acme/lib.git" });
    expect(route.calls.map((call) => call.path)).toEqual([
      "acme/app.git",
      "acme/lib.git",
    ]);

    now = T0 + HOUR - REFRESH_BEFORE_EXPIRY_MS - 1;
    await project.get(QUERY);
    expect(route.calls).toHaveLength(2);

    now = T0 + HOUR - REFRESH_BEFORE_EXPIRY_MS;
    const refreshed = await project.get(QUERY);
    expect(route.calls).toHaveLength(3);
    expect(refreshed?.password).toBe(`${TOKEN}-3`);
  });

  test("an uncovered repo (404) is null and is asked again next time", async () => {
    const route = fakeRoute();
    const project = source(route.issue);
    const query = { ...QUERY, path: "other/repo.git" };
    expect(await project.get(query)).toBeNull();
    expect(await project.get(query)).toBeNull();
    expect(route.calls).toHaveLength(2);
  });

  test("a query without a path is null and never reaches the route", async () => {
    const route = fakeRoute();
    expect(await source(route.issue).get({ ...QUERY, path: null })).toBeNull();
    expect(route.calls).toEqual([]);
  });

  for (const [status, code] of [
    [403, "GIT_CREDENTIAL_WRITE_NOT_ALLOWED"],
    [409, "GIT_CREDENTIAL_APP_PERMISSION_MISSING"],
    [422, "GIT_CREDENTIAL_HOST_UNSUPPORTED"],
    [400, "GITHUB_APP_NOT_CONFIGURED"],
  ] as const) {
    test(`a ${String(status)} ${code} is null`, async () => {
      const route = fakeRoute(failure(status, code));
      expect(await source(route.issue).get(QUERY)).toBeNull();
    });
  }

  test("a 5xx rejects with the status and code only", async () => {
    const route = fakeRoute(failure(502, "GITHUB_REQUEST_FAILED"));
    const error = await rejection(source(route.issue).get(QUERY));
    expect(error.message).toBe(
      "The git credential route answered HTTP 502 GITHUB_REQUEST_FAILED.",
    );
  });

  test("an unparseable expiry rejects without echoing the token", async () => {
    const route = fakeRoute({
      answer: {
        ok: true,
        credential: {
          username: "x-access-token",
          password: TOKEN,
          expiresAt: "soon",
        },
      },
    });
    const error = await rejection(source(route.issue).get(QUERY));
    expect(error.message).not.toContain(TOKEN);
  });
});

function runContext(
  overrides: Partial<GitCredentialRunContext> = {},
): GitCredentialRunContext {
  return {
    taskRunId: createUuidV7(),
    claimToken: "claim",
    repoGitUrl: "https://github.com/acme/app.git",
    access: "read",
    appCovered: false,
    issueGitCredential: fakeRoute().issue,
    ...overrides,
  };
}

describe("projectGitCredentialSourceFactory", () => {
  test("passes the run's access to the route", async () => {
    const route = fakeRoute();
    const project = projectGitCredentialSourceFactory(
      runContext({ access: "write", issueGitCredential: route.issue }),
    );
    await project.get(QUERY);
    expect(route.calls[0]?.access).toBe("write");
  });

  test("issues nothing when the worker client has no API", async () => {
    const project = projectGitCredentialSourceFactory(
      runContext({ issueGitCredential: null }),
    );
    expect(project.mode).toBe("project");
    expect(await project.get(QUERY)).toBeNull();
  });
});

describe("selectGitCredentialSourceFactory", () => {
  const stub = (mode: "host" | "project"): GitCredentialSource => ({
    mode,
    get: () => Promise.resolve(null),
  });
  const factories = {
    host: () => stub("host"),
    project: () => stub("project"),
  };

  test("auto picks project when the App covers the repo, else host", () => {
    const auto = selectGitCredentialSourceFactory("auto", factories);
    expect(auto(runContext({ appCovered: true })).mode).toBe("project");
    expect(auto(runContext({ appCovered: false })).mode).toBe("host");
  });

  test("host and project ignore appCovered", () => {
    for (const appCovered of [true, false]) {
      expect(
        selectGitCredentialSourceFactory(
          "host",
          factories,
        )(runContext({ appCovered })).mode,
      ).toBe("host");
      expect(
        selectGitCredentialSourceFactory(
          "project",
          factories,
        )(runContext({ appCovered })).mode,
      ).toBe("project");
    }
  });
});

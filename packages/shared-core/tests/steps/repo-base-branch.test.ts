import { describe, expect, test } from "bun:test";
import {
  MAX_REPO_BASE_BRANCH_LENGTH,
  findDisallowedBaseBranchTokens,
  isValidGitBranchName,
  repoConfigInputSchema,
  resolveRepoConfig,
} from "../../src/steps/repo-config";

type RawRepo = Record<string, string | Record<string, string>>;

const issuesOf = (repo: RawRepo): string[] => {
  const result = repoConfigInputSchema.safeParse(repo);
  return result.success
    ? []
    : result.error.issues.map(
        (issue) => `${issue.path.map(String).join(".")} ${issue.message}`,
      );
};

describe("repoConfigInputSchema — baseBranch", () => {
  test("accepts input and env tokens", () => {
    expect(
      issuesOf({
        mode: "readWrite",
        baseBranch:
          "feature/{{input.ticket.id}}-{{env.TICKET_NUMBER}}-{{input.ticket.platformKey}}",
        workBranch: { kind: "base" },
      }),
    ).toEqual([]);
    expect(
      issuesOf({ mode: "readOnly", baseBranch: "{{env.BRANCH}}" }),
    ).toEqual([]);
  });

  test.each([
    ["{{scarn.artifactsDir}}", "unknown root"],
    ["{{env}}", "bare env"],
    ["{{env.A.B}}", "nested env"],
    ["{{result.branch}}", "result"],
  ])("rejects %j (%s)", (baseBranch) => {
    expect(issuesOf({ mode: "readOnly", baseBranch })).toEqual([
      "baseBranch may only use {{input.…}} and {{env.NAME}} tokens",
    ]);
  });

  test("rejects a work item token, pointing at the step's input", () => {
    expect(
      issuesOf({ mode: "readOnly", baseBranch: "{{workItem.platformKey}}" }),
    ).toEqual([
      "baseBranch {{workItem.platformKey}} is no longer supported: bind it into the step's input and use {{input.…}}",
    ]);
  });

  test("rejects a newline", () => {
    expect(issuesOf({ mode: "readWrite", baseBranch: "a\nb" })).toContain(
      "baseBranch must be a single line",
    );
  });

  test("rejects a value over the length limit", () => {
    expect(
      issuesOf({
        mode: "readOnly",
        baseBranch: "a".repeat(MAX_REPO_BASE_BRANCH_LENGTH + 1),
      }),
    ).not.toEqual([]);
  });

  test.each([
    "main..dev",
    "has space",
    "tilde~1",
    "caret^",
    "colon:x",
    "what?",
    "star*",
    "br[acket",
    "back\\slash",
    "tab\tname",
    "-leading-dash",
    "/leading-slash",
    "trailing/",
    "name.lock",
    "dir/name.lock",
    "trailing.",
    "double//slash",
    "at@{brace",
    "@",
    ".hidden",
    "dir/.hidden",
    "",
  ])("rejects the invalid literal %j", (baseBranch) => {
    expect(isValidGitBranchName(baseBranch)).toBe(false);
    expect(issuesOf({ mode: "readOnly", baseBranch })).not.toEqual([]);
  });

  test("checks the literal parts around tokens", () => {
    for (const baseBranch of ["bad branch/{{env.X}}", "{{env.X}}.lock"]) {
      expect(issuesOf({ mode: "readWrite", baseBranch })).toEqual([
        "baseBranch must be a valid branch name (git check-ref-format --branch)",
      ]);
    }
  });

  test.each(["main", "release/2026.11", "feature/ABC-123_fix", "a@b", "x.y"])(
    "accepts the valid literal %j",
    (baseBranch) => {
      expect(isValidGitBranchName(baseBranch)).toBe(true);
      expect(issuesOf({ mode: "readOnly", baseBranch })).toEqual([]);
    },
  );

  test("lists disallowed tokens in order", () => {
    expect(
      findDisallowedBaseBranchTokens(
        "{{result.a}}-{{input.b}}-{{env.C.D}}-{{workItem.title}}-{{env.E}}",
      ),
    ).toEqual(["result", "env.C.D", "workItem.title"]);
  });

  test("workBranch is rejected on readOnly and must be a known kind", () => {
    expect(
      issuesOf({ mode: "readOnly", workBranch: { kind: "base" } }),
    ).not.toEqual([]);
    expect(
      issuesOf({ mode: "readWrite", workBranch: { kind: "other" } }),
    ).not.toEqual([]);
  });
});

describe("repoConfigInputSchema — message", () => {
  const messageIssues = (message: string) =>
    issuesOf({ mode: "readWrite", message });

  test("rejects a message over 500 characters and accepts 500", () => {
    expect(messageIssues("a".repeat(501))[0]).toMatch(/^message /);
    expect(messageIssues("a".repeat(500))).toEqual([]);
  });

  test("rejects a newline, an env token and an unknown root", () => {
    expect(messageIssues("one\ntwo")).toEqual([
      "message must be a single line",
    ]);
    expect(messageIssues("deploy {{env.API_TOKEN}}")[0]).toMatch(/tokens/);
    expect(messageIssues("{{scarn.artifactsDir}}")[0]).toMatch(/tokens/);
  });

  test("rejects a work item token, pointing at the step's input", () => {
    expect(messageIssues("fix {{workItem.title}}")).toEqual([
      "message {{workItem.title}} is no longer supported: bind it into the step's input and use {{input.…}}",
    ]);
  });

  test("rejects an unknown mode, onPushFailure and a message on readOnly", () => {
    expect(issuesOf({ mode: "none" })).not.toEqual([]);
    expect(issuesOf({ mode: "write" })).not.toEqual([]);
    expect(issuesOf({ mode: "readWrite", onPushFailure: "ignore" })[0]).toMatch(
      /^onPushFailure /,
    );
    expect(issuesOf({ mode: "readOnly", message: "x" })).not.toEqual([]);
  });
});

describe("resolveRepoConfig — branch defaults", () => {
  test("fills null and create", () => {
    expect(resolveRepoConfig({ mode: "readOnly" })).toEqual({
      mode: "readOnly",
      gitCredentials: "auto",
      baseBranch: null,
    });
    expect(resolveRepoConfig({ mode: "readWrite" })).toMatchObject({
      baseBranch: null,
      workBranch: { kind: "create" },
    });
  });

  test("keeps explicit values and is idempotent", () => {
    const resolved = resolveRepoConfig({
      mode: "readWrite",
      baseBranch: "ephemeral-{{env.TICKET_NUMBER}}",
      workBranch: { kind: "base" },
    });
    expect(resolved).toMatchObject({
      baseBranch: "ephemeral-{{env.TICKET_NUMBER}}",
      workBranch: { kind: "base" },
    });
    expect(resolveRepoConfig(resolved)).toEqual(resolved);
  });

  test("an omitted repo resolves to readWrite for every runtime", () => {
    expect(resolveRepoConfig()).toEqual({
      mode: "readWrite",
      message: null,
      onPushFailure: "fail",
      gitCredentials: "auto",
      baseBranch: null,
      workBranch: { kind: "create" },
    });
  });
});

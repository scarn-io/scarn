import { describe, expect, test } from "bun:test";
import {
  isFullCommitSha,
  repoCheckoutTemplate,
  repoConfigInputSchema,
  repoConfigSchema,
  resolveRepoConfig,
} from "../../src/steps/repo-config";

const SHA1 = "0123456789abcdef0123456789abcdef01234567";
const SHA256 = "0123456789abcdef".repeat(4);

const issuesOf = (sha: string): string[] => {
  const result = repoConfigInputSchema.safeParse({ mode: "commit", sha });
  return result.success
    ? []
    : result.error.issues.map(
        (issue) => `${issue.path.map(String).join(".")} ${issue.message}`,
      );
};

describe("isFullCommitSha", () => {
  test.each([SHA1, SHA256])("accepts %s", (sha) => {
    expect(isFullCommitSha(sha)).toBe(true);
  });

  test.each([
    "",
    SHA1.slice(1),
    `${SHA1}0`,
    SHA256.slice(1),
    SHA1.toUpperCase(),
    "g".repeat(40),
    `${SHA1}\n`,
    ` ${SHA1}`,
    "main",
  ])("rejects %j", (sha) => {
    expect(isFullCommitSha(sha)).toBe(false);
  });
});

describe("repoConfigInputSchema — commit", () => {
  test.each([
    SHA1,
    SHA256,
    "{{input.sha}}",
    "{{input.event.head_sha}}",
    "{{env.SHA}}",
  ])("accepts %j", (sha) => {
    expect(issuesOf(sha)).toEqual([]);
  });

  test.each([
    ["", "empty"],
    ["0123456", "short"],
    [SHA1.toUpperCase(), "uppercase"],
    ["z".repeat(40), "not hex"],
    ["main", "a branch"],
    ["refs/heads/{{input.branch}}", "text around a token that is not hex"],
  ])("rejects %j (%s)", (sha) => {
    expect(issuesOf(sha)).toEqual([
      "sha must be a full commit SHA (40 or 64 lowercase hex characters) or a template that renders to one",
    ]);
  });

  test.each([`${SHA1}\n${SHA1}`, `${SHA1}\n`, "{{input.sha}}\n"])(
    "rejects the newline in %j",
    (sha) => {
      expect(issuesOf(sha)).toContain("sha must be a single line");
    },
  );

  test.each(["{{result.x}}", "{{env}}", "{{env.A.B}}", "{{scarn.sha}}"])(
    "rejects the token in %j",
    (sha) => {
      expect(issuesOf(sha)).toEqual([
        "sha may only use {{input.…}} and {{env.NAME}} tokens",
      ]);
    },
  );

  test("rejects a work item token, pointing at the step's input", () => {
    expect(issuesOf("{{workItem.x}}")).toEqual([
      "sha {{workItem.x}} is no longer supported: bind it into the step's input and use {{input.…}}",
    ]);
  });

  test("requires sha", () => {
    expect(repoConfigInputSchema.safeParse({ mode: "commit" }).success).toBe(
      false,
    );
  });

  test.each([
    { baseBranch: "main" },
    { message: "fix" },
    { onPushFailure: "warn" },
    { workBranch: { kind: "create" } },
    { gitCredentials: "write" },
  ])("rejects the stray or invalid field %j", (field) => {
    const repo = { mode: "commit", sha: SHA1, gitCredentials: "auto" };
    expect(repoConfigInputSchema.safeParse({ ...repo, ...field }).success).toBe(
      false,
    );
    expect(repoConfigSchema.safeParse({ ...repo, ...field }).success).toBe(
      false,
    );
  });

  test("sha is rejected on the branch modes", () => {
    for (const mode of ["readOnly", "readWrite"]) {
      expect(repoConfigInputSchema.safeParse({ mode, sha: SHA1 }).success).toBe(
        false,
      );
    }
  });
});

describe("resolveRepoConfig — commit", () => {
  test("fills only gitCredentials", () => {
    expect(resolveRepoConfig({ mode: "commit", sha: SHA1 })).toEqual({
      mode: "commit",
      sha: SHA1,
      gitCredentials: "auto",
    });
  });

  test("round-trips through both schemas", () => {
    const resolved = resolveRepoConfig({
      mode: "commit",
      sha: "{{input.sha}}",
      gitCredentials: "none",
    });
    expect(resolved).toEqual({
      mode: "commit",
      sha: "{{input.sha}}",
      gitCredentials: "none",
    });
    expect(repoConfigSchema.parse(resolved)).toEqual(resolved);
    expect(resolveRepoConfig(repoConfigInputSchema.parse(resolved))).toEqual(
      resolved,
    );
  });
});

describe("repoCheckoutTemplate", () => {
  test("names the field that decides the checkout", () => {
    expect(
      repoCheckoutTemplate({ mode: "commit", sha: "{{env.SHA}}" }),
    ).toEqual({ field: "sha", template: "{{env.SHA}}" });
    expect(
      repoCheckoutTemplate({ mode: "readOnly", baseBranch: "main" }),
    ).toEqual({ field: "baseBranch", template: "main" });
  });

  test("is null when neither is set", () => {
    expect(repoCheckoutTemplate(null)).toBeNull();
    expect(repoCheckoutTemplate(undefined)).toBeNull();
    expect(repoCheckoutTemplate({ mode: "readWrite" })).toBeNull();
    expect(repoCheckoutTemplate(resolveRepoConfig())).toBeNull();
  });
});

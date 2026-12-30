import { describe, expect, test } from "bun:test";
import {
  BaseBranchEnvUndeclaredError,
  renderCommitSha,
  type BaseBranchEnvVar,
} from "../../../../src/work/task-run/application/render-base-branch";
import { RepoBranchInvalidError } from "../../../../src/work/task-run/application/repo-branch-invalid-error";
import { rejectionOf } from "./helpers/orchestrator-launch-fakes";

const SHA = "0123456789abcdef0123456789abcdef01234567";

const envVars: BaseBranchEnvVar[] = [
  { name: "SHA", source: "inherit", from: "CI_SHA", secret: false },
  {
    name: "FROM_INPUT",
    source: "value",
    value: "{{input.sha}}",
    secret: false,
  },
  { name: "TOKEN", source: "inherit", from: "TOKEN", secret: true },
];

function render(template: string, sha: string = SHA) {
  return renderCommitSha(template, {
    inputJson: { sha },
    envVars,
    workerEnv: { CI_SHA: SHA, TOKEN: SHA },
  });
}

function failureOf(template: string, sha?: string) {
  return rejectionOf(Promise.resolve().then(() => render(template, sha)));
}

describe("renderCommitSha", () => {
  test("renders a literal, input tokens and env tokens", () => {
    for (const template of [
      SHA,
      "{{input.sha}}",
      "{{ env.SHA }}",
      "{{env.FROM_INPUT}}",
    ]) {
      expect(render(template)).toBe(SHA);
    }
  });

  test("accepts a SHA-256 repository's SHA", () => {
    const sha256 = "a".repeat(64);
    expect(render("{{input.sha}}", sha256)).toBe(sha256);
  });

  test.each([
    ["a branch name", "main"],
    ["a short SHA", SHA.slice(0, 7)],
    ["an uppercase SHA", SHA.toUpperCase()],
    ["an option", `--${SHA}`],
    ["a trailing newline", `${SHA}\n`],
    ["an empty value", ""],
  ])("rejects %s, naming repo.sha", async (_label, sha) => {
    const error = await failureOf("{{input.sha}}", sha);
    expect(error).toBeInstanceOf(RepoBranchInvalidError);
    expect((error as Error).message).toContain("repo.sha");
  });

  test("rejects a secret variable without exposing its value", async () => {
    const error = await failureOf("{{env.TOKEN}}");
    expect(error).toBeInstanceOf(RepoBranchInvalidError);
    expect((error as Error).message).toContain("commit SHAs end up in logs");
    expect((error as Error).message).not.toContain(SHA);
  });

  test("rejects an undeclared variable, naming repo.sha", async () => {
    const error = await failureOf("{{env.NOPE}}");
    expect(error).toBeInstanceOf(BaseBranchEnvUndeclaredError);
    expect((error as Error).message).toStartWith("repo.sha reads {{env.NOPE}}");
  });
});

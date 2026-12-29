import { describe, expect, test } from "bun:test";
import type { StepDefinitionSpec } from "@scarn/sdk/steps";
import { checkStepRepoFormats } from "../../src/steps/check-step-repo-formats";

const step = (
  key: string,
  repo: Record<string, string | null> | undefined,
): StepDefinitionSpec => ({ key, repo }) as unknown as StepDefinitionSpec;

describe("checkStepRepoFormats", () => {
  test("accepts valid repos, a resolved repo and an omitted one", () => {
    expect(
      checkStepRepoFormats([
        step("rw", { mode: "readWrite", message: "fix: {{result.summary}}" }),
        step("ro", { mode: "readOnly", gitCredentials: "none" }),
        step("resolved", {
          mode: "readWrite",
          message: null,
          onPushFailure: "fail",
        }),
        step("none", undefined),
      ]),
    ).toEqual([]);
  });

  test("names the step, the check and the field", () => {
    const issues = checkStepRepoFormats([
      step("leaky", { mode: "readWrite", message: "deploy {{env.API_TOKEN}}" }),
    ]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ check: "repo", severity: "error" });
    expect(issues[0]?.message).toMatch(/^Step "leaky" repo message: .*tokens/);
  });

  test("reports the removed none mode", () => {
    const issues = checkStepRepoFormats([step("dev", { mode: "none" })]);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.message).toMatch(/^Step "dev" repo mode: /);
  });
});

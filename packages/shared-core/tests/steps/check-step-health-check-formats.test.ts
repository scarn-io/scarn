import { describe, expect, test } from "bun:test";
import type { StepDefinitionSpec } from "@scarn/sdk/steps";
import { checkStepHealthCheckFormats } from "../../src/steps/check-step-health-check-formats";

const step = (
  key: string,
  healthChecksJson: StepDefinitionSpec["healthChecksJson"],
): StepDefinitionSpec =>
  ({ key, healthChecksJson }) as unknown as StepDefinitionSpec;

describe("checkStepHealthCheckFormats", () => {
  test("accepts valid tool and cli checks", () => {
    expect(
      checkStepHealthCheckFormats([
        step("ok", [
          { tool: "ping" },
          { kind: "cli", command: ["gh", "--version"] },
        ]),
        step("none", null),
      ]),
    ).toEqual([]);
  });

  test("names the step, the check and the field", () => {
    const issues = checkStepHealthCheckFormats([
      step("bad", [{ tool: "ping" }, { tool: "ping", timeoutSeconds: 4000 }]),
    ]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      check: "health-check",
      severity: "error",
    });
    expect(issues[0]?.message).toMatch(
      /^Step "bad" health check #2 timeoutSeconds: /,
    );
  });

  test("reports an unknown field", () => {
    const issues = checkStepHealthCheckFormats([
      step("bad", [{ tool: "ping", bogus: 1 } as unknown as { tool: string }]),
    ]);
    expect(issues[0]?.message).toMatch(/^Step "bad" health check #1: /);
  });
});

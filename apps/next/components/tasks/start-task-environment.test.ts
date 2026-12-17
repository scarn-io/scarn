import { describe, expect, test } from "bun:test";
import {
  buildEnvironmentInput,
  isEnvironmentLocked,
  mapStartTaskError,
} from "./start-task-environment";

const problem = (code: string) => ({
  status: 422,
  value: { status: 422, code, detail: `failed: ${code}` },
});

describe("isEnvironmentLocked", () => {
  test("locks only a step's inline environment", () => {
    const inline = { environment: { kind: "inline" } } as never;
    const named = { environment: { kind: "named", name: "staging" } } as never;
    expect(isEnvironmentLocked("step", inline)).toBe(true);
    expect(isEnvironmentLocked("step", named)).toBe(false);
    expect(isEnvironmentLocked("prompt", inline)).toBe(false);
    expect(isEnvironmentLocked("step", null)).toBe(false);
  });
});

describe("buildEnvironmentInput", () => {
  test("is undefined when nothing is chosen", () => {
    expect(buildEnvironmentInput("")).toBeUndefined();
  });

  test("names the chosen override", () => {
    expect(buildEnvironmentInput("staging")).toEqual({ name: "staging" });
  });
});

describe("mapStartTaskError", () => {
  test("puts environment errors on the Environment field", () => {
    for (const code of [
      "ENVIRONMENT_OVERRIDE_INLINE",
      "ENVIRONMENT_NOT_FOUND",
      "ENVIRONMENT_OVERRIDE_INCOMPATIBLE",
    ]) {
      expect(mapStartTaskError(problem(code).value)).toEqual({
        environment: `failed: ${code}`,
      });
    }
  });

  test("falls back to a general message", () => {
    expect(mapStartTaskError(new Error("network"))).toEqual({
      general: "Couldn't start the task.",
    });
  });
});

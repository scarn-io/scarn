import { describe, expect, test } from "bun:test";
import {
  buildEnvironmentInput,
  mapStartTaskError,
} from "./start-task-environment";

const problem = (code: string) => ({
  status: 422,
  value: { status: 422, code, detail: `failed: ${code}` },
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

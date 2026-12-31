import { describe, expect, test } from "bun:test";
import { healthCheckSchema } from "../../src/steps/health-checks";

describe("healthCheckSchema", () => {
  test("normalizes a legacy no-kind shape to kind: 'tool'", () => {
    const result = healthCheckSchema.parse({
      tool: "browser_navigate",
      mcp: "playwright",
    });
    expect(result).toEqual({
      kind: "tool",
      tool: "browser_navigate",
      mcp: "playwright",
      severity: "required",
      timeoutSeconds: 15,
    });
  });

  test("parses an explicit kind: 'tool' shape unchanged", () => {
    const result = healthCheckSchema.parse({
      kind: "tool",
      tool: "my_plugin_tool",
    });
    expect(result).toMatchObject({ kind: "tool", tool: "my_plugin_tool" });
  });

  test("rejects an unknown extra field on the tool arm", () => {
    expect(() =>
      healthCheckSchema.parse({
        tool: "browser_navigate",
        bogus: "field",
      }),
    ).toThrow();
  });

  test("rejects the removed timeoutMs field", () => {
    expect(() =>
      healthCheckSchema.parse({
        tool: "browser_navigate",
        timeoutMs: 15000,
      }),
    ).toThrow();
  });

  test("accepts a fractional timeoutSeconds", () => {
    const result = healthCheckSchema.parse({
      tool: "browser_navigate",
      timeoutSeconds: 0.5,
    });
    expect(result).toMatchObject({ timeoutSeconds: 0.5 });
  });

  test("rejects a timeoutSeconds of zero or above an hour", () => {
    expect(() =>
      healthCheckSchema.parse({ tool: "browser_navigate", timeoutSeconds: 0 }),
    ).toThrow();
    expect(() =>
      healthCheckSchema.parse({
        tool: "browser_navigate",
        timeoutSeconds: 3601,
      }),
    ).toThrow();
  });

  test("parses a kind: 'cli' shape, defaulting expectExitCode to 0", () => {
    const result = healthCheckSchema.parse({
      kind: "cli",
      command: ["gh", "--version"],
    });
    expect(result).toEqual({
      kind: "cli",
      command: ["gh", "--version"],
      expectExitCode: 0,
      severity: "required",
      timeoutSeconds: 15,
    });
  });

  test("rejects a cli check with a missing command", () => {
    expect(() =>
      healthCheckSchema.parse({
        kind: "cli",
      }),
    ).toThrow();
  });

  test("rejects a cli check with an empty command array", () => {
    expect(() =>
      healthCheckSchema.parse({
        kind: "cli",
        command: [],
      }),
    ).toThrow();
  });

  test("rejects a cli check whose command contains an empty string", () => {
    expect(() =>
      healthCheckSchema.parse({
        kind: "cli",
        command: ["gh", ""],
      }),
    ).toThrow();
  });

  test("rejects an unknown extra field on the cli arm", () => {
    expect(() =>
      healthCheckSchema.parse({
        kind: "cli",
        command: ["gh", "--version"],
        tool: "not-allowed-here",
      }),
    ).toThrow();
  });

  test("rejects an unknown kind literal with a clear discriminant error", () => {
    let error: unknown;
    try {
      healthCheckSchema.parse({ kind: "skill", tool: "whatever" });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).toContain("kind");
  });
});

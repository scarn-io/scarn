import { describe, expect, test } from "bun:test";
import {
  envVarsSchema,
  EnvironmentInvalidError,
  resolveEnvironment,
  type ResolvedEnvironmentRefInput,
} from "../../src/environment";

const deps = {
  devcontainerExists: () => Promise.resolve(false),
};

describe("persisted environment resolution", () => {
  test("resolves historical vars structurally without reapplying write refinements", async () => {
    const historicalValue = {
      name: "HOME",
      source: "value" as const,
      value: "x".repeat(4097),
      secret: true,
    };
    const historicalInherit = {
      name: "HOME",
      source: "inherit" as const,
      from: "SCARN_OLD",
      secret: true,
      optional: false,
      default: "historical-default",
      mcp: "",
    };
    const entries = [
      historicalValue,
      ...Array.from({ length: 65 }, () => historicalInherit),
    ];
    const ref = {
      kind: "inline" as const,
      envJson: entries.map((entry) => ({ ...entry, futureKey: "ignored" })),
    };
    expect(envVarsSchema.safeParse(ref.envJson).success).toBe(false);
    expect(await resolveEnvironment(deps, ref)).toEqual({
      source: "inline",
      runtime: { kind: "managed", id: "bun1" },
      envVars: entries.map((entry) => ({ ...entry, applies: "agent" })),
    });
  });

  test("persisted inline vars still require their stored structure", async () => {
    const ref = {
      kind: "inline",
      envJson: [{ name: "HOME", source: "value", value: 123, secret: false }],
    };
    expect(
      await resolveEnvironment(
        deps,
        ref as unknown as ResolvedEnvironmentRefInput,
      ),
    ).toBeInstanceOf(EnvironmentInvalidError);
  });
});

import { inlineEnvironment } from "./inline-environment";
import { describe, expect, test } from "bun:test";
import { Repo, Runtime, defineCodeStep, defineStep } from "../src";
import { compileEnvironment } from "../src/steps/runtime";
import { compileRepo, type RepoSpec } from "../src/steps/repo";
import { checkRuntime } from "../src/validation/validate-runtime";

describe("runtime-kind contract", () => {
  test("repo default and explicit pathless devcontainer stay distinct", () => {
    expect(compileEnvironment(undefined)).toBeNull();
    expect(compileEnvironment({})?.runtime).toBeUndefined();
    expect(
      compileEnvironment({ runtime: Runtime.devcontainer() }),
    ).toMatchObject({
      kind: "inline",
      runtime: { kind: "devcontainer" },
    });
  });

  test.each([
    Runtime.host(),
    Runtime.devcontainer({ config: "ci/devcontainer.json" }),
    Runtime.managed.node24(),
    Runtime.image("ghcr.io/acme/agent:1"),
  ] as const)("compiles %j without legacy execution fields", (runtime) => {
    const compiled = compileEnvironment({ runtime });
    expect(compiled).toMatchObject({
      kind: "inline",
      runtime,
    });
    for (const field of [
      "executionMode",
      "runtimeKind",
      "devcontainerConfigPath",
      "managedRuntime",
    ]) {
      expect(compiled).not.toHaveProperty(field);
    }
  });

  test("defineCodeStep still defaults to managed bun1", () => {
    const step = defineCodeStep({ key: "code", name: "Code", fn: () => ({}) });
    expect(inlineEnvironment(step.environment)?.runtime).toEqual({
      kind: "managed",
      id: "bun1",
    });
    expect(checkRuntime([step])).toEqual([]);
  });

  test.each([
    Runtime.host(),
    Runtime.devcontainer(),
    Runtime.managed.bun1(),
    Runtime.image("ghcr.io/acme/agent:1"),
  ])("all runtime kinds support both repo modes", (runtime) => {
    for (const repo of [Repo.readOnly(), Repo.readWrite()]) {
      const step = defineStep({
        key: "step",
        name: "Step",
        agentPrompt: "go",
        environment: { runtime },
        repo,
      });
      expect(step.repo?.mode).toBe(repo.mode);
      expect(checkRuntime([step])).toEqual([]);
    }
  });

  test("removed repo mode none is rejected rather than normalized", () => {
    expect(Object.keys(Repo)).not.toContain("none");
    expect(() =>
      compileRepo({ mode: "none" } as unknown as RepoSpec),
    ).toThrow();
    expect(compileRepo(Repo.readOnly({ gitCredentials: "none" }))).toEqual({
      mode: "readOnly",
      gitCredentials: "none",
    });
  });
});

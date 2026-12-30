import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { Env, Repo, defineCodeStep, defineStep } from "../src";
import { defineEnvironment } from "../src/environments";
import { compileRepo } from "../src/steps/repo";

const SHA = "0123456789abcdef0123456789abcdef01234567";

const ci = defineEnvironment({
  name: "ci",
  vars: {
    SHA: Env.inherit(),
    TOKEN: Env.secret("TOKEN"),
    HIDDEN: Env.inherit({ secret: true }),
  },
});

const errorOf = (run: () => object) => {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a throw");
};

describe("Repo.commit", () => {
  test("a static SHA", () => {
    expect(Repo.commit(SHA)).toEqual({ mode: "commit", sha: SHA });
    expect(compileRepo(Repo.commit(SHA))).toEqual({ mode: "commit", sha: SHA });
  });

  test("keeps gitCredentials", () => {
    expect(compileRepo(Repo.commit(SHA, { gitCredentials: "none" }))).toEqual({
      mode: "commit",
      sha: SHA,
      gitCredentials: "none",
    });
  });

  test("branch and commit options are type errors", () => {
    // @ts-expect-error a commit has no base branch
    Repo.commit(SHA, { baseBranch: "main" });
    // @ts-expect-error a commit step commits nothing
    Repo.commit(SHA, { message: "fix" });
  });

  test("a SHA from the input compiles to its token", () => {
    const input = z.object({ sha: z.string() });
    const agent = defineStep({
      key: "review",
      name: "Review",
      input,
      repo: ({ input }) => Repo.commit(input.sha),
      agentPrompt: "go",
    });
    const code = defineCodeStep({
      key: "test",
      name: "Test",
      inputSchema: input,
      fn: () => ({}),
      repo: ({ input }) => Repo.commit(input.sha),
    });
    for (const step of [agent, code]) {
      expect(step.repo).toEqual({ mode: "commit", sha: "{{input.sha}}" });
    }
  });
});

describe("Repo.commit — env tokens", () => {
  const agent = (
    environment: Parameters<typeof defineStep>[0]["environment"],
    sha: string,
  ) =>
    defineStep({
      key: "ci",
      name: "CI",
      environment,
      repo: Repo.commit(sha),
      agentPrompt: "go",
    });
  const code = (
    environment: Parameters<typeof defineCodeStep>[0]["environment"],
    sha: string,
  ) =>
    defineCodeStep({
      key: "ci",
      name: "CI",
      fn: () => ({}),
      environment,
      repo: Repo.commit(sha),
    });

  test("a declared non-secret var passes", () => {
    for (const define of [agent, code]) {
      expect(define(ci, "{{env.SHA}}").repo).toEqual({
        mode: "commit",
        sha: "{{env.SHA}}",
      });
    }
  });

  test("undeclared and secret vars throw STEP_REPO_COMMIT_INVALID", () => {
    for (const define of [agent, code]) {
      for (const [name, problem] of [
        ["MISSING", "names a var the environment does not declare"],
        ["TOKEN", "names a secret var"],
        ["HIDDEN", "names a secret var"],
      ] as const) {
        const error = errorOf(() => define(ci, `{{env.${name}}}`));
        expect(error).toMatchObject({ code: "STEP_REPO_COMMIT_INVALID" });
        expect(String(error)).toContain(
          `Step "ci" repo: sha {{env.${name}}} ${problem}`,
        );
      }
    }
  });

  test("an environment known by name is left to the server", () => {
    expect(agent("ci", "{{env.ANYTHING}}").repo).toEqual({
      mode: "commit",
      sha: "{{env.ANYTHING}}",
    });
  });
});

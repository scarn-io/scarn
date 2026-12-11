import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { Repo, defineStep } from "../src";
import { compileRepo, type RepoSpec } from "../src/definitions/steps/repo";

describe("compileRepo — message rejections", () => {
  const compile = (message: string) =>
    compileRepo(Repo.readWrite({ message }), { stepKey: "s" });

  test("rejects a message over 500 characters", () => {
    expect(() => compile("a".repeat(501))).toThrow(/^Step "s" repo: message/);
  });

  test("accepts a 500 character message", () => {
    expect(compile("a".repeat(500))).toEqual({
      mode: "readWrite",
      message: "a".repeat(500),
    });
  });

  test("rejects a newline", () => {
    expect(() => compile("one\ntwo")).toThrow(/single line/);
  });

  test("rejects an env token", () => {
    expect(() => compile("deploy {{env.API_TOKEN}}")).toThrow(/tokens/);
  });

  test("rejects an unknown root", () => {
    expect(() => compile("{{scarn.artifactsDir}}")).toThrow(/tokens/);
  });

  test("rejects a work item token, pointing at the step's input", () => {
    expect(() => compile("fix {{workItem.title}}")).toThrow(
      `Step "s" repo: message {{workItem.title}} is no longer supported: bind it into the step's input and use {{input.…}}`,
    );
  });

  test("defineStep rejects {{workItem.title}} in a commit message", () => {
    expect(() =>
      defineStep({
        key: "s",
        name: "S",
        agentPrompt: "go",
        repo: Repo.readWrite({ message: "{{workItem.title}}" }),
      }),
    ).toThrow(/\{\{workItem\.title\}\} is no longer supported/);
  });

  test("defineStep rejects {{workItem.platformKey}} in a base branch", () => {
    expect(() =>
      defineStep({
        key: "s",
        name: "S",
        agentPrompt: "go",
        repo: Repo.readOnly({ baseBranch: "{{workItem.platformKey}}" }),
      }),
    ).toThrow(
      `Step "s" repo: baseBranch {{workItem.platformKey}} is no longer supported: bind it into the step's input and use {{input.…}}`,
    );
  });

  test("a ticket key bound into the step's input compiles", () => {
    const step = defineStep({
      key: "s",
      name: "S",
      agentPrompt: "go",
      input: z.object({ ticketKey: z.string() }),
      repo: ({ input }) =>
        Repo.readWrite({
          baseBranch: `feature/${input.ticketKey}`,
          message: `${input.ticketKey}: done`,
        }),
    });
    expect(step.repo).toEqual({
      mode: "readWrite",
      baseBranch: "feature/{{input.ticketKey}}",
      message: "{{input.ticketKey}}: done",
    });
  });

  test("rejects an unknown onPushFailure from untyped callers", () => {
    expect(() =>
      compileRepo(
        { mode: "readWrite", onPushFailure: "ignore" } as unknown as RepoSpec,
        undefined,
      ),
    ).toThrow(/onPushFailure/);
  });
});

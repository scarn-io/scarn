import { describe, expect, expectTypeOf, test } from "bun:test";
import { z } from "zod";
import { Env, Repo, WorkBranch, defineCodeStep, defineStep } from "../src";
import { defineEnvironment } from "../src/environments";
import { compileRepo } from "../src/steps/repo";

const frontend = defineEnvironment({
  name: "frontend",
  vars: {
    TICKET_NUMBER: Env.inherit(),
    MODE: Env.value({ value: "fast" }),
    TOKEN: Env.secret("TOKEN"),
  },
});

describe("WorkBranch", () => {
  test("create() and base() are the wire values", () => {
    expect(WorkBranch.create()).toEqual({ kind: "create" });
    expect(WorkBranch.base()).toEqual({ kind: "base" });
  });
});

describe("Repo branch options", () => {
  test("readOnly and readWrite keep baseBranch", () => {
    expect(Repo.readOnly({ baseBranch: "main" })).toEqual({
      mode: "readOnly",
      baseBranch: "main",
    });
    expect(
      Repo.readWrite({
        baseBranch: "main",
        workBranch: WorkBranch.base(),
      }),
    ).toEqual({
      mode: "readWrite",
      baseBranch: "main",
      workBranch: { kind: "base" },
    });
  });

  test("workBranch on readOnly and startFrom are type errors", () => {
    // @ts-expect-error a readOnly step commits nothing, so it has no work branch
    Repo.readOnly({ workBranch: WorkBranch.base() });
    // @ts-expect-error a set baseBranch always wins; there is no startFrom
    Repo.readWrite({ startFrom: "base" });
  });
});

describe("compileRepo — baseBranch tokens", () => {
  test("each token kind compiles from proxies", () => {
    const config = compileRepo<
      { ticket: { id: string; platformKey: string } },
      unknown,
      { TICKET_NUMBER: string }
    >(({ input, env }) =>
      Repo.readWrite({
        baseBranch: `feature/${input.ticket.id}-${env.TICKET_NUMBER}-${input.ticket.platformKey}`,
        workBranch: WorkBranch.base(),
      }),
    );
    expect(config).toEqual({
      mode: "readWrite",
      baseBranch:
        "feature/{{input.ticket.id}}-{{env.TICKET_NUMBER}}-{{input.ticket.platformKey}}",
      workBranch: { kind: "base" },
    });
  });

  test("a bare proxy compiles to its token", () => {
    expect(
      compileRepo(({ env }) => Repo.readOnly({ baseBranch: env.BRANCH })),
    ).toEqual({
      mode: "readOnly",
      baseBranch: "{{env.BRANCH}}",
    });
  });
});

describe("repo env typing", () => {
  test("a handle types env from its declared, non-secret vars", () => {
    const spec = defineStep({
      key: "apply",
      name: "Apply",
      environment: frontend,
      repo: ({ env }) => {
        const ticket: string = env.TICKET_NUMBER;
        const mode: string = env.MODE;
        // @ts-expect-error secrets are dropped from env
        void env.TOKEN;
        // @ts-expect-error undeclared keys are rejected
        void env.NOT_DECLARED;
        return Repo.readWrite({
          baseBranch: `ephemeral-${ticket}-${mode}`,
          workBranch: WorkBranch.base(),
        });
      },
      agentPrompt: "go",
    });
    expect(spec.repo).toEqual({
      mode: "readWrite",
      baseBranch: "ephemeral-{{env.TICKET_NUMBER}}-{{env.MODE}}",
      workBranch: { kind: "base" },
    });
  });

  test("inline vars type env strictly", () => {
    defineStep({
      key: "inline",
      name: "Inline",
      input: z.object({ id: z.string() }),
      environment: { vars: { LEVEL: "info", KEY: Env.secret("KEY") } },
      repo: ({ env }) => {
        // @ts-expect-error secrets are dropped from env
        void env.KEY;
        return Repo.readOnly({ baseBranch: env.LEVEL });
      },
      agentPrompt: "go",
    });
  });

  test("a name types env as a string record", () => {
    defineStep({
      key: "named",
      name: "Named",
      environment: "frontend",
      repo: ({ env }) => {
        expectTypeOf(env).toEqualTypeOf<Record<string, string>>();
        return Repo.readOnly({ baseBranch: String(env.ANYTHING) });
      },
      agentPrompt: "go",
    });
  });

  test("defineCodeStep types env the same way", () => {
    const spec = defineCodeStep({
      key: "code",
      name: "Code",
      fn: () => ({}),
      environment: frontend,
      repo: ({ env }) => {
        // @ts-expect-error secrets are dropped from env
        void env.TOKEN;
        return Repo.readWrite({ baseBranch: env.TICKET_NUMBER });
      },
    });
    expect(spec.repo).toEqual({
      mode: "readWrite",
      baseBranch: "{{env.TICKET_NUMBER}}",
    });
    defineCodeStep({
      key: "code-named",
      name: "Code named",
      fn: () => ({}),
      environment: "frontend",
      repo: ({ env }) => {
        expectTypeOf(env).toEqualTypeOf<Record<string, string>>();
        return Repo.readOnly();
      },
    });
    defineCodeStep({
      key: "code-inline",
      name: "Code inline",
      fn: () => ({}),
      environment: { vars: { LEVEL: "info" } },
      repo: ({ env }) => {
        // @ts-expect-error undeclared keys are rejected
        void env.OTHER;
        return Repo.readOnly({ baseBranch: env.LEVEL });
      },
    });
  });
});

import { TAG } from "../src/brands";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import {
  defineCodeStep,
  defineStep,
  Features,
  toStepSpec,
  type StepDefinitionSpec,
  type StepRef,
} from "../src/steps";
import { findCodeStepInModule } from "../src/push/code-step-lookup";
import { collectDefinitionsFromDirectory } from "../src/push/collect-definitions";
import { pushFromDirectory } from "../src/push/push-from-directory";
import { authoringError } from "./test-support";

type Equal<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;

const STEPS_MODULE_PATH = join(import.meta.dir, "../src/steps/index.ts");

const plan = defineStep({
  key: "plan",
  name: "Plan",
  agentPrompt: "Plan it.",
  input: z.object({ issue: z.string() }),
  result: z.object({ files: z.array(z.string()) }),
  errors: ["NoPlan", "TooBig"],
});

const shout = defineCodeStep({
  key: "shout",
  name: "Shout",
  inputSchema: z.object({ text: z.string() }),
  resultSchema: z.object({ loud: z.string() }),
  fn: (input) => ({ loud: input.text.toUpperCase() }),
  errors: ["Hoarse"],
});

describe("step handles", () => {
  test("defineStep and defineCodeStep return callable handles carrying the spec fields", () => {
    expect(typeof plan).toBe("function");
    expect(typeof shout).toBe("function");
    expect(plan.key).toBe("plan");
    expect(plan.name).toBe("Plan");
    expect(plan.kind).toBe("user_defined");
    expect(plan.prompt).toBe("Plan it.");
    expect(plan.errors).toEqual(["NoPlan", "TooBig"]);
    expect(shout.kind).toBe("code");
    expect(shout.errors).toEqual(["Hoarse"]);
    expect(Object.keys(plan)).toContain("name");
  });

  test("calling a handle records a pipeline target and runs nothing", () => {
    expect<object>(plan({ issue: "#1" })).toEqual({
      [TAG]: "pipeline_target",
      to: "plan",
    });
    expect<object>(shout({ text: "hi" })).toEqual({
      [TAG]: "pipeline_target",
      to: "shout",
    });
  });

  test("chain methods are not spec fields", () => {
    expect(Object.keys(plan)).not.toContain("next");
    expect(typeof plan.next).toBe("function");
    expect(Object.keys(toStepSpec(plan))).not.toContain("retry");
  });

  test("errors default to an empty list", () => {
    const step = defineStep({ key: "s", name: "S", agentPrompt: "p" });
    expect(step.errors).toEqual([]);
  });

  test("rejects empty and duplicate error names", () => {
    expect(
      authoringError(() =>
        defineStep({
          key: "s",
          name: "S",
          agentPrompt: "p",
          errors: ["A", "A"],
        }),
      ).code,
    ).toBe("STEP_ERROR_NAME_DUPLICATE");
    expect(
      authoringError(() =>
        defineCodeStep({ key: "c", name: "C", fn: () => ({}), errors: [" "] }),
      ).code,
    ).toBe("STEP_ERROR_NAME_EMPTY");
  });

  test("retry compiles to retryJson, leaving the retry chain method alone", () => {
    const step = defineStep({
      key: "s",
      name: "S",
      agentPrompt: "p",
      errors: ["MergeConflict"],
      retry: [{ on: ["MergeConflict", "Scarn.Timeout"], maxAttempts: 2 }],
    });
    expect(step.retryJson).toEqual([
      { on: ["MergeConflict", "Scarn.Timeout"], maxAttempts: 2 },
    ]);
    expect(typeof step.retry).toBe("function");
    expect(
      defineStep({ key: "t", name: "T", agentPrompt: "p" }).retryJson,
    ).toEqual([]);
  });

  test("turns and grants compile onto the spec", () => {
    const step = defineStep({
      key: "s",
      name: "S",
      agentPrompt: "p",
      turns: { until: "finished", max: 40 },
      features: [Features.workItems.read({ scope: "children" })],
    });
    const spec = toStepSpec(step);
    expect(spec.maxTurns).toBe(40);
    expect(spec.grants).toEqual([
      { resource: "workItem", action: "read", scope: "children" },
    ]);

    const plain = toStepSpec(
      defineStep({ key: "t", name: "T", agentPrompt: "p" }),
    );
    expect("maxTurns" in plain).toBe(false);
    expect("grants" in plain).toBe(false);
  });

  test("rejects a turns.max that is not a positive integer", () => {
    const withMax = (max: number) => () =>
      defineStep({
        key: "s",
        name: "S",
        agentPrompt: "p",
        turns: { until: "finished", max },
      });
    expect(authoringError(withMax(0)).code).toBe("STEP_TURNS_INVALID");
    expect(authoringError(withMax(1.5)).code).toBe("STEP_TURNS_INVALID");
  });

  test("Features.grantRequests() without turns is refused", () => {
    expect(
      authoringError(() =>
        defineStep({
          key: "prototype",
          name: "Prototype",
          agentPrompt: "p",
          features: [Features.grantRequests()],
        }),
      ).code,
    ).toBe("STEP_TURNS_REQUIRED");
  });

  test("a node's maxTurns on a step without turns is an authoring error", () => {
    const plain = defineStep({ key: "plain", name: "P", agentPrompt: "p" });
    expect(authoringError(() => plain.settings({ maxTurns: 3 })).code).toBe(
      "PIPELINE_MAX_TURNS_UNSUPPORTED",
    );
    const talky = defineStep({
      key: "talky",
      name: "T",
      agentPrompt: "p",
      turns: { until: "finished", max: 5 },
    });
    expect(() => talky.settings({ maxTurns: 3 })).not.toThrow();
  });

  test("concurrency compiles onto defineStep and defineCodeStep specs", () => {
    const step = defineStep({
      key: "s",
      name: "S",
      agentPrompt: "p",
      concurrency: { max: 1, waiting: 1 },
    });
    expect(toStepSpec(step).concurrency).toEqual({ max: 1, waiting: 1 });

    const code = defineCodeStep({
      key: "c",
      name: "C",
      fn: () => ({}),
      concurrency: { max: 2, waiting: 0 },
    });
    expect(toStepSpec(code).concurrency).toEqual({ max: 2, waiting: 0 });

    const plain = toStepSpec(
      defineStep({ key: "t", name: "T", agentPrompt: "p" }),
    );
    expect("concurrency" in plain).toBe(false);
  });

  test("concurrency per: project compiles; per: workItem compiles as the default", () => {
    const step = defineStep({
      key: "s",
      name: "S",
      agentPrompt: "p",
      concurrency: { max: 1, waiting: 1, per: "project" },
    });
    expect(toStepSpec(step).concurrency).toEqual({
      max: 1,
      waiting: 1,
      per: "project",
    });

    const code = defineCodeStep({
      key: "c",
      name: "C",
      fn: () => ({}),
      concurrency: { max: 2, waiting: 0, per: "workItem" },
    });
    expect(toStepSpec(code).concurrency).toEqual({ max: 2, waiting: 0 });
  });

  test("rejects a concurrency with an unknown per", () => {
    expect(
      authoringError(() =>
        defineStep({
          key: "s",
          name: "S",
          agentPrompt: "p",
          concurrency: {
            max: 1,
            waiting: 0,
            per: "repo" as unknown as "project",
          },
        }),
      ).code,
    ).toBe("STEP_CONCURRENCY_INVALID");
  });

  test("rejects a concurrency with a bad max or waiting", () => {
    expect(
      authoringError(() =>
        defineStep({
          key: "s",
          name: "S",
          agentPrompt: "p",
          concurrency: { max: 0, waiting: 1 },
        }),
      ).code,
    ).toBe("STEP_CONCURRENCY_INVALID");
    expect(
      authoringError(() =>
        defineCodeStep({
          key: "c",
          name: "C",
          fn: () => ({}),
          concurrency: { max: 1.5, waiting: 1 },
        }),
      ).code,
    ).toBe("STEP_CONCURRENCY_INVALID");
    expect(
      authoringError(() =>
        defineStep({
          key: "s",
          name: "S",
          agentPrompt: "p",
          concurrency: { max: 1, waiting: -1 },
        }),
      ).code,
    ).toBe("STEP_CONCURRENCY_INVALID");
  });

  test("rejects a retry on an undeclared error or with a bad maxAttempts", () => {
    expect(
      authoringError(() =>
        defineStep({
          key: "s",
          name: "S",
          agentPrompt: "p",
          retry: [{ on: ["MergeConflict" as never], maxAttempts: 1 }],
        }),
      ).code,
    ).toBe("STEP_RETRY_ERROR_UNKNOWN");
    expect(
      authoringError(() =>
        defineCodeStep({
          key: "c",
          name: "C",
          fn: () => ({}),
          retry: [{ on: ["Scarn.All"], maxAttempts: 0 }],
        }),
      ).code,
    ).toBe("STEP_RETRY_INVALID");
  });

  test("toStepSpec returns a plain object with every spec field", () => {
    const spec = toStepSpec(plan);

    expect(typeof spec).toBe("object");
    expect(Object.keys(spec).sort()).toEqual(Object.keys(plan).sort());
    expect(spec.name).toBe("Plan");
    expect(spec.errors).toEqual(["NoPlan", "TooBig"]);
    expect(JSON.parse(JSON.stringify(spec))).toEqual(spec);
    expect(structuredClone(spec)).toEqual(spec);
  });

  test("handles satisfy StepRef with their input, result and error types", () => {
    const planRef: StepRef<
      { issue: string },
      { files: string[] },
      "NoPlan" | "TooBig"
    > = plan;
    const shoutRef: StepRef<{ text: string }, { loud: string }, "Hoarse"> =
      shout;
    const asSpec: StepDefinitionSpec = plan;

    const typeChecks: [
      Assert<Equal<(typeof plan)["errors"], readonly ("NoPlan" | "TooBig")[]>>,
      Assert<Equal<(typeof shout)["__input"], { text: string }>>,
      Assert<Equal<(typeof shout)["__result"], { loud: string }>>,
      Assert<
        Equal<
          ReturnType<typeof defineStep<z.ZodObject, z.ZodObject>>["errors"],
          readonly never[]
        >
      >,
    ] = [true, true, true, true];
    // @ts-expect-error -- a step's args are typed against its input
    plan({ issue: 1 });
    // @ts-expect-error -- an undeclared error name is not part of the type
    const wrongErrors: StepRef<unknown, unknown, "Other"> = plan;

    expect(typeChecks).toEqual([true, true, true, true]);
    expect([planRef.key, shoutRef.key, asSpec.key, wrongErrors.key]).toEqual([
      "plan",
      "shout",
      "plan",
      "plan",
    ]);
  });
});

describe("step handles through collect and push", () => {
  const previousFetch = globalThis.fetch;
  let dir: string | undefined;

  afterEach(() => {
    globalThis.fetch = previousFetch;
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  function writeStepsModule(): string {
    dir = mkdtempSync(join(tmpdir(), "scarn-step-handle-test-"));
    writeFileSync(
      join(dir, "steps.ts"),
      `import { defineCodeStep, defineStep } from "${pathToFileURL(STEPS_MODULE_PATH).href}";

export const plan = defineStep({
  key: "plan",
  name: "Plan",
  agentPrompt: "Plan it.",
  errors: ["NoPlan", "TooBig"],
});

export const shout = defineCodeStep({
  key: "shout",
  name: "Shout",
  fn: (input) => ({ loud: String(input).toUpperCase() }),
  errors: ["Hoarse"],
});
`,
    );
    return dir;
  }

  test("collect returns the handle's spec unchanged, as plain JSON-safe objects", async () => {
    const builderDir = writeStepsModule();
    const mod = (await import(
      pathToFileURL(join(builderDir, "steps.ts")).href
    )) as { plan: StepDefinitionSpec; shout: StepDefinitionSpec };

    const collected = await collectDefinitionsFromDirectory(builderDir);
    const byKey = new Map(collected.steps.map((step) => [step.key, step]));
    const collectedPlan = byKey.get("plan");
    const collectedShout = byKey.get("shout");

    for (const step of collected.steps) {
      expect(typeof step).toBe("object");
      expect(JSON.parse(JSON.stringify(step))).toEqual(step);
    }
    expect(collectedPlan).toEqual(toStepSpec(mod.plan));

    const shoutWithoutFn = toStepSpec(mod.shout);
    delete shoutWithoutFn.entrypoint;
    expect(collectedShout).toEqual({
      ...shoutWithoutFn,
      entrypointJson: { sourceFile: ".scarn/pipeline-builder/steps.ts" },
    });
    expect(typeof findCodeStepInModule(mod, "shout")).toBe("function");
  });

  test("push sends each handle's declared errors to the server", async () => {
    const builderDir = writeStepsModule();
    const bodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (input: Request) => {
      const connectors = input.url.endsWith("/connectors");
      if (input.method === "PUT" && !connectors) {
        bodies.push((await input.clone().json()) as Record<string, unknown>);
      }
      const answer = input.url.endsWith("/definitions/validate")
        ? { valid: true, issues: [] }
        : connectors
          ? {
              published: [],
              created: [],
              unchanged: [],
              orphaned: [],
              reconnectRequired: [],
            }
          : { id: "x" };
      return new Response(JSON.stringify(answer), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as unknown as typeof globalThis.fetch;

    await pushFromDirectory(builderDir, {
      baseUrl: "https://scarn.example.com",
      projectId: "proj-1",
      fetch: (input, init) => globalThis.fetch(input, init),
      log: () => undefined,
    });

    expect(
      bodies
        .map((body) => ({ key: body["key"], errors: body["errors"] }))
        .sort((a, b) => String(a.key).localeCompare(String(b.key))),
    ).toEqual([
      { key: "plan", errors: ["NoPlan", "TooBig"] },
      { key: "shout", errors: ["Hoarse"] },
    ]);
  });
});

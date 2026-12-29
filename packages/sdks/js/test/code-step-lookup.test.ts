import { describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { defineCodeStep } from "../src/steps/define-code-step";
import { toStepSpec, type StepDefinitionSpec } from "../src/steps";
import {
  findCodeStepInModule,
  stepsInModule,
} from "../src/push/code-step-lookup";
import { PIPELINE_BUILDER_DIR } from "../src/push/pipeline-builder-dir";
import { collectDefinitionsFromDirectory } from "../src/push/collect-definitions";

function userDefinedStep(key: string): StepDefinitionSpec {
  return {
    key,
    name: key,
    description: null,
    kind: "user_defined",
    status: "active",
    environment: null,
    prompt: "hello",
    inputSchemaJson: null,
    resultSchemaJson: null,
    opencodeMcpJson: null,
    healthChecksJson: null,
  };
}

describe("findCodeStepInModule", () => {
  test("finds a code step exported by name", () => {
    const fn = () => 1;
    const step = defineCodeStep({ key: "exported", name: "Exported", fn });

    expect(findCodeStepInModule({ step }, "exported")).toBe(fn);
  });

  test("returns undefined for an unknown key", () => {
    const step = defineCodeStep({
      key: "exported",
      name: "Exported",
      fn: () => 1,
    });

    expect(findCodeStepInModule({ step }, "other")).toBeUndefined();
  });

  test("ignores non-code steps with a matching key", () => {
    const mod = { step: userDefinedStep("same-key") };

    expect(findCodeStepInModule(mod, "same-key")).toBeUndefined();
  });

  test("ignores a code spec without a function at entrypoint.fn", () => {
    const step = defineCodeStep({ key: "no-fn", name: "No fn", fn: () => 1 });
    const stripped = toStepSpec(step);
    delete stripped.entrypoint;

    expect(findCodeStepInModule({ step: stripped }, "no-fn")).toBeUndefined();
  });

  test("throws when two distinct fns are registered under one key", () => {
    const first = defineCodeStep({ key: "dup", name: "Dup", fn: () => 1 });
    const second = defineCodeStep({ key: "dup", name: "Dup", fn: () => 2 });

    expect(() => findCodeStepInModule({ first, second }, "dup")).toThrow(
      /"dup" is ambiguous/,
    );
  });

  test("does not throw when the same fn is exported under two keys", () => {
    const fn = () => 1;
    const first = defineCodeStep({ key: "both", name: "Both", fn });
    const second = defineCodeStep({ key: "both", name: "Both", fn });

    expect(findCodeStepInModule({ first, second }, "both")).toBe(fn);
  });
});

describe("stepsInModule", () => {
  test("dedupes a step exported under two names", () => {
    const step = defineCodeStep({ key: "once", name: "Once", fn: () => 1 });
    const alias = step;

    expect(stepsInModule({ step, alias })).toEqual([step]);
  });

  test("ignores the default export", () => {
    const step = defineCodeStep({
      key: "default",
      name: "Default",
      fn: () => 1,
    });

    expect(stepsInModule({ default: step })).toEqual([]);
  });
});

describe("collector parity", () => {
  test("every collected code step is found by findCodeStepInModule in its sourceFile", async () => {
    const dir = realpathSync(
      mkdtempSync(join(tmpdir(), "scarn-code-step-lookup-test-")),
    );
    const stepModule = join(import.meta.dir, "../src/steps/define-code-step");
    const importSpecifier = relative(dir, stepModule);
    const header = `import { defineCodeStep } from "${importSpecifier}";\n`;

    try {
      writeFileSync(
        join(dir, "exported.ts"),
        `${header}
export function helper(input) { return input; }
export const byReference = defineCodeStep({ key: "by-reference", name: "By reference", fn: helper });
export const inlineArrow = defineCodeStep({ key: "inline-arrow", name: "Inline arrow", fn: (input) => input });
`,
      );
      writeFileSync(
        join(dir, "pipeline.ts"),
        `${header}
const shared = defineCodeStep({ key: "shared", name: "Shared", fn: () => "shared" });
export { shared };
`,
      );

      const collected = await collectDefinitionsFromDirectory(dir);
      const codeSteps = collected.steps.filter((s) => s.kind === "code");
      expect(codeSteps.map((s) => s.key).sort()).toEqual([
        "by-reference",
        "inline-arrow",
        "shared",
      ]);

      for (const step of codeSteps) {
        const sourceFile = step.entrypointJson?.sourceFile ?? "";
        expect(sourceFile).not.toBe("");
        const absolute = join(dir, relative(PIPELINE_BUILDER_DIR, sourceFile));
        const mod = (await import(pathToFileURL(absolute).href)) as Record<
          string,
          unknown
        >;
        expect(typeof findCodeStepInModule(mod, step.key)).toBe("function");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

import { describe, expect } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  saveOutputsFixedPrefix,
  saveOutputsPath,
} from "@/files/project-file/domain/save-outputs";
import { saveOutputsRulesSchema } from "@/files/project-file/contracts/save-outputs-rules";
import { CoreValidationError } from "@/lib/errors";
import {
  StepDefinitionEntity,
  type CreateStepDefinitionEntityProps,
} from "@/pipeline-definitions/step-definition/domain/step-definition-entity";
import type { Grant } from "@/tasks/task/contracts/grants";
import { concurrentTest } from "tests/utils";

const codeStep = (
  grants: Grant[],
  saveOutputs: { from: string; to: string }[],
): CreateStepDefinitionEntityProps => ({
  projectId: createUuidV7(),
  key: "weekly-report",
  name: "Weekly report",
  prompt: null,
  version: 1,
  kind: "code",
  entrypointJson: { sourceFile: ".scarn/report.ts" },
  inputSchemaJson: { type: "object" },
  resultSchemaJson: { type: "object" },
  taskExecutionConfigId: createUuidV7(),
  grants,
  saveOutputs,
  status: "active",
});

const codeOf = (run: () => unknown): string | null => {
  try {
    run();
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(CoreValidationError);
    return (error as CoreValidationError).code;
  }
};

describe("saveOutputs rules", () => {
  concurrentTest.each([
    ["report/**", "report/"],
    ["report/*.html", "report/"],
    ["a/b/**/*.csv", "a/b/"],
    ["**", ""],
    ["*.html", ""],
    ["summary.md", ""],
    ["out/summary.md", "out/"],
  ])("the fixed prefix of %s is %p", (from, prefix) => {
    expect(saveOutputsFixedPrefix(from)).toBe(prefix);
  });

  concurrentTest(
    "a matched output keeps its path below the glob's fixed prefix",
    () => {
      const rule = { from: "report/**", to: "/reports/weekly" };
      expect(saveOutputsPath(rule, "report/index.html")).toBe(
        "/reports/weekly/index.html" as never,
      );
      expect(saveOutputsPath(rule, "report/assets/app.css")).toBe(
        "/reports/weekly/assets/app.css" as never,
      );
      expect(saveOutputsPath(rule, "reports/index.html")).toBeNull();
      expect(saveOutputsPath(rule, "notes.txt")).toBeNull();
    },
  );

  concurrentTest("'*' matches within one segment, into the root folder", () => {
    const rule = { from: "*.html", to: "/" };
    expect(saveOutputsPath(rule, "a.html")).toBe("/a.html" as never);
    expect(saveOutputsPath(rule, "dir/a.html")).toBeNull();
  });

  concurrentTest("a pattern without wildcards saves that one output", () => {
    const rule = { from: "out/summary.md", to: "/reports" };
    expect(saveOutputsPath(rule, "out/summary.md")).toBe(
      "/reports/summary.md" as never,
    );
    expect(saveOutputsPath(rule, "out/other.md")).toBeNull();
  });

  concurrentTest.each([
    ["an absolute from", { from: "/report/**", to: "/reports" }],
    ["an empty from", { from: "", to: "/reports" }],
    ["a '..' segment", { from: "../x/**", to: "/reports" }],
    ["a to under /runs", { from: "**", to: "/runs/x" }],
    ["a to with a trailing slash", { from: "**", to: "/reports/" }],
  ])("refuses %s", (_label, rule) => {
    expect(saveOutputsRulesSchema.safeParse([rule]).success).toBe(false);
  });
});

describe("saveOutputs on a step definition", () => {
  const write = (path: string, overwrite?: boolean): Grant => ({
    resource: "files",
    action: "write",
    path,
    ...(overwrite === undefined ? {} : { overwrite }),
  });

  concurrentTest("keeps rules a write or delete grant covers", () => {
    const rules = [
      { from: "report/**", to: "/reports/weekly" },
      { from: "*.csv", to: "/scratch/data" },
    ];
    const step = StepDefinitionEntity.create(
      codeStep(
        [
          write("/reports"),
          { resource: "files", action: "delete", path: "/scratch" },
        ],
        rules,
      ),
    );
    expect(step.saveOutputs).toEqual(rules);
    expect(step.toJSON().saveOutputs).toEqual(rules);
  });

  concurrentTest("defaults to no rules", () => {
    expect(
      StepDefinitionEntity.create({
        ...codeStep([], []),
        saveOutputs: undefined,
      }).saveOutputs,
    ).toEqual([]);
  });

  concurrentTest("refuses a to no write grant covers", () => {
    expect(
      codeOf(() =>
        StepDefinitionEntity.create(
          codeStep(
            [{ resource: "files", action: "read", path: "/" }, write("/inbox")],
            [{ from: "**", to: "/reports" }],
          ),
        ),
      ),
    ).toBe("STEP_DEFINITION_SAVE_OUTPUTS_UNGRANTED");
  });

  concurrentTest("refuses a malformed rule", () => {
    expect(
      codeOf(() =>
        StepDefinitionEntity.create(
          codeStep([write("/")], [{ from: "/abs/**", to: "/reports" }]),
        ),
      ),
    ).toBe("STEP_DEFINITION_SAVE_OUTPUTS_INVALID");
  });
});

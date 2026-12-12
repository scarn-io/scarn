import { describe, expect } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { CoreValidationError } from "@/lib/errors";
import { createStepDefinitionInputSchema } from "@/pipeline-definitions/step-definition/contracts/step-definition-contracts";
import { readStoredStepDefinition } from "@/pipeline-definitions/step-definition/contracts/step-definition-stored";
import { StepDefinitionEntity } from "@/pipeline-definitions/step-definition/domain/step-definition-entity";
import { concurrentTest } from "tests/utils";
import v1CodeFixture from "../fixtures/v1-code.json";
import v2CodePackageFixture from "../fixtures/v2-code-package.json";

const projectId = "019a0000-0000-7000-8000-000000000000";

const packageEntrypoint = v2CodePackageFixture.entrypointJson;

const codeInput = (entrypointJson: object) => ({
  projectId,
  key: "jira-import",
  name: "Jira import",
  description: null,
  prompt: null,
  version: 1,
  kind: "code" as const,
  entrypointJson,
  inputSchemaJson: { type: "object" },
  resultSchemaJson: { type: "object" },
  status: "active" as const,
});

const entrypointIssues = (entrypointJson: object) => {
  const result = createStepDefinitionInputSchema.safeParse(
    codeInput(entrypointJson),
  );
  return result.success
    ? []
    : result.error.issues.map((issue) => issue.path.join("."));
};

describe("package entrypoint write rules", () => {
  concurrentTest("accepts a package entrypoint and a source file", () => {
    expect(entrypointIssues(packageEntrypoint)).toEqual([]);
    expect(entrypointIssues({ sourceFile: ".scarn/steps.ts" })).toEqual([]);
  });

  for (const spec of [
    "git+https://github.com/acme/steps.git",
    "github:acme/steps",
    "file:../steps",
    "workspace:*",
    "link:../steps",
    "https://example.com/steps.tgz",
    "^0.14.2",
    "~0.14.2",
    "0.14",
    "latest",
  ]) {
    concurrentTest(`rejects the version spec ${spec}`, () => {
      expect(
        entrypointIssues({ ...packageEntrypoint, versionSpec: spec }),
      ).toContain("entrypointJson.versionSpec");
      expect(
        entrypointIssues({ ...packageEntrypoint, resolvedVersion: spec }),
      ).toContain("entrypointJson.resolvedVersion");
    });
  }

  for (const [name, change] of [
    ["an invalid package name", { package: "Not A Package" }],
    ["a sha1 integrity", { integrity: "sha1-abc=" }],
    ["a module leaving the package", { module: "../evil" }],
    ["an absolute module", { module: "/etc/passwd" }],
    ["a factory that isn't an identifier", { factory: "a.b" }],
    ["options without a key", { options: { site: "x" } }],
    ["options naming another key", { options: { key: "other" } }],
  ] as const) {
    concurrentTest(`rejects ${name}`, () => {
      const issues = entrypointIssues({ ...packageEntrypoint, ...change });
      expect(issues).not.toEqual([]);
      expect(issues.every((issue) => issue.startsWith("entrypointJson"))).toBe(
        true,
      );
    });
  }

  concurrentTest("the entity refuses options naming another key", () => {
    const create = () =>
      StepDefinitionEntity.create({
        ...codeInput({ ...packageEntrypoint, options: { key: "other" } }),
        projectId: createUuidV7(),
        entrypointJson: {
          ...packageEntrypoint,
          kind: "package",
          options: { key: "other" },
        },
        taskExecutionConfigId: null,
      });
    expect(create).toThrow(CoreValidationError);
  });

  concurrentTest("the entity keeps a package entrypoint as given", () => {
    const entity = StepDefinitionEntity.create({
      ...codeInput(packageEntrypoint),
      projectId: createUuidV7(),
      entrypointJson: { ...packageEntrypoint, kind: "package" },
      taskExecutionConfigId: null,
    });
    expect(entity.entrypointJson as unknown).toEqual(packageEntrypoint);
  });
});

describe("package entrypoint stored reader", () => {
  const columnsOf = (fixture: typeof v2CodePackageFixture) => ({
    ...fixture,
  });

  concurrentTest("reads the v2 code-package fixture", () => {
    const read = readStoredStepDefinition(
      v2CodePackageFixture.schemaVersion,
      columnsOf(v2CodePackageFixture),
    );
    expect(read.success).toBe(true);
    expect(read.success && (read.value.entrypointJson as unknown)).toEqual(
      packageEntrypoint,
    );
  });

  concurrentTest("still reads a source-file entrypoint with no kind", () => {
    const read = readStoredStepDefinition(1, v1CodeFixture);
    expect(read.success && read.value.entrypointJson).toEqual({
      sourceFile: ".scarn/example/steps.ts",
    });
  });

  concurrentTest(
    "doesn't re-apply the write rules to a stored package entrypoint",
    () => {
      const read = readStoredStepDefinition(2, {
        ...v2CodePackageFixture,
        entrypointJson: {
          ...packageEntrypoint,
          versionSpec: "^0.14.0",
          integrity: "sha1-old",
        },
      });
      expect(read.success).toBe(true);
    },
  );

  concurrentTest(
    "a package entrypoint missing its factory is unreadable",
    () => {
      const withoutFactory = Object.fromEntries(
        Object.entries(packageEntrypoint).filter(
          ([name]) => name !== "factory",
        ),
      );
      const read = readStoredStepDefinition(2, {
        ...v2CodePackageFixture,
        entrypointJson: withoutFactory,
      });
      expect(read.success).toBe(false);
    },
  );
});

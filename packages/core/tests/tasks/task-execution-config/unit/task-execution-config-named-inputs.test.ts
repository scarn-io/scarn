import { describe, expect } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { CoreValidationError } from "@/lib/errors";
import type { TaskExecutionConfigContentInput } from "@/tasks/task-execution-config/contracts/task-execution-config-contracts";
import { readStoredTaskExecutionConfig } from "@/tasks/task-execution-config/contracts/task-execution-config-stored";
import { TaskExecutionConfigEntity } from "@/tasks/task-execution-config/domain/task-execution-config-entity";
import { taskExecutionConfigFromRow } from "@/tasks/task-execution-config/infra/drizzle-task-execution-config-repo";
import { concurrentTest } from "tests/utils";
import v5NamedInputsFixture from "../fixtures/v5-named-inputs.json";
import v5NamedFixture from "../fixtures/v5-named.json";

const projectId = createUuidV7();

const create = (environment: TaskExecutionConfigContentInput["environment"]) =>
  TaskExecutionConfigEntity.create({
    projectId,
    content: { environment, git: null, mcp: null, healthChecks: null },
  });

/**
 * The hash of `{ kind: "named", name: "browser" }` with every other field
 * null, as computed before named environments could bind inputs.
 */
const NAMED_BROWSER_HASH_BEFORE_INPUTS =
  "1a881dd16dfd9affed855f64319cb53ddc9fd133319afbbe2d20881af315aadd";

describe("named environment input bindings in a task execution config", () => {
  concurrentTest("reads the v5 named fixture without inputs as stored", () => {
    expect<object>(readStoredTaskExecutionConfig(5, v5NamedFixture)).toEqual({
      success: true,
      content: {
        environment: { kind: "named", name: "browser" },
        git: null,
        mcp: null,
        healthChecks: null,
      },
    });
  });

  concurrentTest("reads the v5 named fixture with inputs as stored", () => {
    expect<object>(
      readStoredTaskExecutionConfig(5, v5NamedInputsFixture),
    ).toEqual({
      success: true,
      content: {
        environment: v5NamedInputsFixture.environmentJson,
        git: v5NamedInputsFixture.gitJson,
        mcp: null,
        healthChecks: null,
      },
    });
  });

  concurrentTest("the row mapper keeps the bindings", () => {
    const config = taskExecutionConfigFromRow({
      id: createUuidV7(),
      projectId,
      schemaVersion: v5NamedInputsFixture.schemaVersion,
      environmentJson: v5NamedInputsFixture.environmentJson,
      gitJson: v5NamedInputsFixture.gitJson,
      mcpJson: v5NamedInputsFixture.mcpJson,
      healthChecksJson: v5NamedInputsFixture.healthChecksJson,
      contentHash: "hash",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    expect<object | null>(config.environment).toEqual(
      v5NamedInputsFixture.environmentJson,
    );
  });

  concurrentTest(
    "reads a binding name the write schema rejects (write rules aren't re-applied)",
    () => {
      const read = readStoredTaskExecutionConfig(5, {
        ...v5NamedFixture,
        environmentJson: {
          kind: "named",
          name: "browser",
          inputs: { "app-url": "x" },
        },
      });
      expect(read).toMatchObject({
        success: true,
        content: { environment: { inputs: { "app-url": "x" } } },
      });
      expect(() =>
        create({
          kind: "named",
          name: "browser",
          inputs: { "app-url": "x" },
        }),
      ).toThrow(CoreValidationError);
    },
  );

  concurrentTest("rejects a stored binding that is not a string", () => {
    const read = readStoredTaskExecutionConfig(5, {
      ...v5NamedFixture,
      environmentJson: { kind: "named", name: "browser", inputs: { a: 1 } },
    });
    expect(read.success).toBe(false);
  });

  concurrentTest("a config without inputs hashes as it did before", () => {
    expect(create({ kind: "named", name: "browser" }).contentHash()).toBe(
      NAMED_BROWSER_HASH_BEFORE_INPUTS,
    );
    expect(
      create({ kind: "named", name: "browser", inputs: {} }).contentHash(),
    ).toBe(NAMED_BROWSER_HASH_BEFORE_INPUTS);
  });

  concurrentTest("different bindings hash differently", () => {
    const hashes = [
      create({ kind: "named", name: "browser" }),
      create({ kind: "named", name: "browser", inputs: { locale: "en-US" } }),
      create({ kind: "named", name: "browser", inputs: { locale: "de-DE" } }),
      create({
        kind: "named",
        name: "browser",
        inputs: { appUrl: "{{input.previewUrl}}" },
      }),
    ].map((config) => config.contentHash());
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  concurrentTest("binding key order does not change the hash", () => {
    expect(
      create({
        kind: "named",
        name: "browser",
        inputs: { appUrl: "a", locale: "b" },
      }).contentHash(),
    ).toBe(
      create({
        kind: "named",
        name: "browser",
        inputs: { locale: "b", appUrl: "a" },
      }).contentHash(),
    );
  });

  concurrentTest(
    "drops empty bindings so {} and none are the same content",
    () => {
      expect(
        create({ kind: "named", name: "browser", inputs: {} }).environment,
      ).toEqual({ kind: "named", name: "browser" });
    },
  );
});

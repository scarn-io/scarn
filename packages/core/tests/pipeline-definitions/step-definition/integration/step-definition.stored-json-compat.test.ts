/**
 * Stored `step_definitions` rows stay readable as the step-definition write
 * rules evolve. Rows are written directly, bypassing the entity, to stand in
 * for step definitions created by older code. See
 * `docs/persistence/json-columns.md`.
 */
import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import type { Logger } from "@scarn/observability/logging";
import { getDb } from "@/lib/db";
import { projects, stepDefinitions } from "@/lib/db/schema";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { stepConcurrencyPer } from "@/pipeline-definitions/step-definition/domain/step-concurrency";
import { DrizzleStepDefinitionRepo } from "@/pipeline-definitions/step-definition/infra/drizzle-step-definition-repo";
import { concurrentTest } from "tests/utils";
import v1AgentFixture from "../fixtures/v1-agent.json";
import v1AgentBundleFieldFixture from "../fixtures/v1-agent-bundle-field.json";
import v1CodeFixture from "../fixtures/v1-code.json";
import v1CodeProjectConcurrencyFixture from "../fixtures/v1-code-project-concurrency.json";
import v1ConcurrencyGroupsFixture from "../fixtures/v1-concurrency-groups.json";
import v1McpToolFixture from "../fixtures/v1-mcp-tool.json";
import v1RetryGrantsConcurrencyFixture from "../fixtures/v1-retry-grants-concurrency.json";
import v2RetryGrantsConcurrencyFixture from "../fixtures/v2-retry-grants-concurrency.json";
import v2CodePackageFixture from "../fixtures/v2-code-package.json";
import v2CodeStoreGrantsFixture from "../fixtures/v2-code-store-grants.json";
import v2CodeFilesGrantsFixture from "../fixtures/v2-code-files-grants.json";
import v2CodeFilesSaveOutputsFixture from "../fixtures/v2-code-files-save-outputs.json";

type StoredRow = {
  schemaVersion: number;
  kind: "built_in" | "user_defined" | "code" | "mcp_tool";
  prompt: string | null;
  entrypointJson: unknown;
  toolCallJson: unknown;
  inputSchemaJson: unknown;
  resultSchemaJson: unknown;
  errorsJson: unknown;
  retryJson: unknown;
  grantsJson: unknown;
  concurrencyJson: unknown;
  concurrencyGroupsJson?: unknown;
  saveOutputsJson?: unknown;
};

const recordingLogger = () => {
  const errors: unknown[][] = [];
  const logger = {
    error: (...args: unknown[]) => errors.push(args),
  } as unknown as Logger;
  return { logger, errors };
};

const seedProject = async (): Promise<UuidV7> => {
  const projectId = createUuidV7();
  await getDb()
    .insert(projects)
    .values({
      id: projectId,
      name: "step-definition stored json compat",
      slug: `step-definition-stored-json-${crypto.randomUUID()}`,
      gitUrl: "https://github.com/example/test-project.git",
      createdByUserId: createUuidV7(),
      orgId: createUuidV7(),
    });
  return projectId;
};

const insertRow = async (
  projectId: UuidV7,
  row: StoredRow,
): Promise<UuidV7> => {
  const id = createUuidV7();
  await getDb()
    .insert(stepDefinitions)
    .values({
      id,
      projectId,
      key: `stored_${crypto.randomUUID()}`,
      name: "Stored step",
      prompt: row.prompt,
      version: 1,
      kind: row.kind,
      entrypointJson: row.entrypointJson,
      toolCallJson: row.toolCallJson,
      inputSchemaJson: row.inputSchemaJson,
      resultSchemaJson: row.resultSchemaJson,
      errorsJson: row.errorsJson,
      retryJson: row.retryJson,
      grantsJson: row.grantsJson,
      concurrencyJson: row.concurrencyJson,
      concurrencyGroupsJson: row.concurrencyGroupsJson,
      saveOutputsJson: row.saveOutputsJson,
      schemaVersion: row.schemaVersion,
      taskExecutionConfigId: null,
      status: "active",
    });
  return id;
};

const rejectionOf = async <T>(promise: Promise<T>) => {
  try {
    await promise;
    return null;
  } catch (error: unknown) {
    return error;
  }
};

const withProject = async (run: (projectId: UuidV7) => Promise<void>) => {
  const projectId = await seedProject();
  try {
    await run(projectId);
  } finally {
    await getDb().delete(projects).where(eq(projects.id, projectId));
  }
};

describe("step definition stored json compatibility", () => {
  for (const [name, fixture] of [
    ["agent", v1AgentFixture],
    ["agent-bundle-field", v1AgentBundleFieldFixture],
    ["code", v1CodeFixture],
    ["mcp-tool", v1McpToolFixture],
    ["retry-grants-concurrency", v1RetryGrantsConcurrencyFixture],
    ["code-project-concurrency", v1CodeProjectConcurrencyFixture],
    ["concurrency-groups", v1ConcurrencyGroupsFixture],
    ["v2 retry-grants-concurrency", v2RetryGrantsConcurrencyFixture],
    ["v2 code-package", v2CodePackageFixture],
    ["v2 code-store-grants", v2CodeStoreGrantsFixture],
    ["v2 code-files-grants", v2CodeFilesGrantsFixture],
    ["v2 code-files-save-outputs", v2CodeFilesSaveOutputsFixture],
  ] as const) {
    concurrentTest(`reads the ${name} fixture through the repo`, () =>
      withProject(async (projectId) => {
        const id = await insertRow(projectId, fixture as StoredRow);
        const repo = new DrizzleStepDefinitionRepo();

        const loaded = await repo.load(id);
        const listed = (await repo.listByProjectId(projectId)).find(
          (stepDefinition) => stepDefinition.id === id,
        );

        for (const stepDefinition of [loaded, listed]) {
          expect<string | undefined>(stepDefinition?.kind).toBe(fixture.kind);
          expect(stepDefinition?.entrypointJson as unknown).toEqual(
            fixture.entrypointJson,
          );
          expect(stepDefinition?.toolCallJson).toEqual(fixture.toolCallJson);
          expect(stepDefinition?.inputSchemaJson).toEqual(
            fixture.inputSchemaJson,
          );
          expect(stepDefinition?.resultSchemaJson as unknown).toEqual(
            fixture.resultSchemaJson,
          );
          expect(stepDefinition?.errors).toEqual(fixture.errorsJson);
          expect(stepDefinition?.retry).toEqual(
            fixture.schemaVersion === 1
              ? fixture.retryJson.map((entry) => ({
                  ...entry,
                  maxAttempts: entry.maxAttempts + 1,
                }))
              : fixture.retryJson,
          );
          expect(stepDefinition?.grants as unknown).toEqual(fixture.grantsJson);
          expect(stepDefinition?.concurrency as unknown).toEqual(
            fixture.concurrencyJson,
          );
          expect(stepDefinition?.concurrencyGroups).toEqual(
            "concurrencyGroupsJson" in fixture
              ? fixture.concurrencyGroupsJson
              : [],
          );
          expect(stepDefinition?.saveOutputs).toEqual(
            "saveOutputsJson" in fixture ? fixture.saveOutputsJson : [],
          );
        }
      }),
    );
  }

  for (const [name, fixture, per] of [
    ["retry-grants-concurrency", v1RetryGrantsConcurrencyFixture, "workItem"],
    ["code-project-concurrency", v1CodeProjectConcurrencyFixture, "project"],
  ] as const) {
    concurrentTest(`the v1 ${name} fixture's limit is per ${per}`, () =>
      withProject(async (projectId) => {
        const id = await insertRow(projectId, fixture as StoredRow);

        const loaded = await new DrizzleStepDefinitionRepo().load(id);

        expect(stepConcurrencyPer(loaded?.concurrency ?? null)).toBe(per);
      }),
    );
  }

  concurrentTest(
    "a v1 row reads with each retry maxAttempts +1, as the v2 fixture",
    () =>
      withProject(async (projectId) => {
        const repo = new DrizzleStepDefinitionRepo();
        const v1 = await repo.load(
          await insertRow(
            projectId,
            v1RetryGrantsConcurrencyFixture as StoredRow,
          ),
        );
        const v2 = await repo.load(
          await insertRow(
            projectId,
            v2RetryGrantsConcurrencyFixture as StoredRow,
          ),
        );
        expect(v1?.retry).toEqual(v2RetryGrantsConcurrencyFixture.retryJson);
        expect(v2?.retry).toEqual(v2RetryGrantsConcurrencyFixture.retryJson);
      }),
  );

  concurrentTest("reads a row that today's write rules would refuse", () =>
    withProject(async (projectId) => {
      const grantsJson = [
        { resource: "workItem", action: "read", scope: "self" },
        { resource: "workItem", action: "read", scope: "self" },
        { resource: "workItem", action: "retired_action", scope: "self" },
      ];
      const id = await insertRow(projectId, {
        ...(v1AgentFixture as StoredRow),
        errorsJson: [" Padded.Error ", "Dup", "Dup"],
        retryJson: [{ on: ["Never.Declared"], maxAttempts: 0 }],
        grantsJson,
        concurrencyJson: { max: 0, waiting: -1 },
        concurrencyGroupsJson: ["a", "a", "b"],
      });

      const loaded = await new DrizzleStepDefinitionRepo().load(id);

      expect(loaded?.errors).toEqual([" Padded.Error ", "Dup", "Dup"]);
      expect(loaded?.retry).toEqual([
        { on: ["Never.Declared"], maxAttempts: 1 },
      ]);
      expect(loaded?.grants as unknown).toEqual(grantsJson);
      expect(loaded?.concurrency).toEqual({ max: 0, waiting: -1 });
      expect(loaded?.concurrencyGroups).toEqual(["a", "a", "b"]);
    }),
  );

  concurrentTest(
    "an unreadable step definition is logged with its id and skipped by list reads, and throws on single reads",
    () =>
      withProject(async (projectId) => {
        const { logger, errors } = recordingLogger();
        const repo = new DrizzleStepDefinitionRepo(logger);
        const readableId = await insertRow(
          projectId,
          v1AgentFixture as StoredRow,
        );
        const badGrantsId = await insertRow(projectId, {
          ...(v1AgentFixture as StoredRow),
          grantsJson: { resource: "workItem" },
        });
        const futureVersionId = await insertRow(projectId, {
          ...(v1AgentFixture as StoredRow),
          schemaVersion: 99,
        });

        const listed = await repo.listByProjectId(projectId);
        expect(listed.map((stepDefinition) => stepDefinition.id)).toEqual([
          readableId,
        ]);

        const loadedMany = await repo.loadMany([
          readableId,
          badGrantsId,
          futureVersionId,
        ]);
        expect(loadedMany.map((stepDefinition) => stepDefinition.id)).toEqual([
          readableId,
        ]);

        const loggedIds = errors.map(
          ([fields]) =>
            (fields as { stepDefinitionId?: string }).stepDefinitionId,
        );
        expect(loggedIds).toContain(badGrantsId);
        expect(loggedIds).toContain(futureVersionId);

        for (const id of [badGrantsId, futureVersionId]) {
          expect(await rejectionOf(repo.load(id))).toMatchObject({
            code: "STEP_DEFINITION_ROW_UNREADABLE",
          });
        }
      }),
  );
});

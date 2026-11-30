/**
 * `DrizzlePipelineGraphVersionRepo.loadMany` serves versions it already read
 * from memory, and only caches reads made outside a transaction.
 */
import { beforeAll, describe, expect } from "bun:test";
import { getDb } from "@/lib/db";
import type { DbExecutor } from "@/lib/db/db-executor";
import { pipelineGraphVersions, pipelineGraphs } from "@/lib/db/schema";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { DrizzlePipelineGraphVersionRepo } from "@/pipeline-definitions/pipeline-graph/infra/drizzle-pipeline-graph-version-repo";
import { concurrentTest } from "tests/utils";
import { createRunsProject } from "tests/pipeline-executions/project-runs/integration/project-runs-test-support";
import v1WayfinderFixture from "../fixtures/v1-wayfinder.json";

const insertVersions = async (
  projectId: UuidV7,
  count: number,
): Promise<UuidV7[]> => {
  const pipelineGraphId = createUuidV7();
  await getDb()
    .insert(pipelineGraphs)
    .values({
      id: pipelineGraphId,
      projectId,
      key: `load_many_cache_${crypto.randomUUID()}`,
      name: "Load many cache",
    });
  const ids = Array.from({ length: count }, () => createUuidV7());
  await getDb()
    .insert(pipelineGraphVersions)
    .values(
      ids.map((id, index) => ({
        id,
        pipelineGraphId,
        version: index + 1,
        definitionJson: v1WayfinderFixture.definitionJson,
        schemaVersion: 1,
        contentHash: crypto.randomUUID(),
      })),
    );
  return ids;
};

/** The shared client, counting the `select`s run through it. */
const countingDb = () => {
  const db = getDb();
  const counter = { selects: 0 };
  const executor = new Proxy(db, {
    get(target, property, receiver) {
      if (property === "select") {
        counter.selects += 1;
      }
      return Reflect.get(target, property, receiver) as unknown;
    },
  }) as DbExecutor;
  return { executor, counter };
};

describe("pipeline graph version loadMany cache", () => {
  let projectId: UuidV7;

  beforeAll(async () => {
    ({ projectId } = await createRunsProject());
  });

  concurrentTest("a second read of the same ids runs no query", async () => {
    const repo = new DrizzlePipelineGraphVersionRepo();
    const ids = await insertVersions(projectId, 2);
    const { executor, counter } = countingDb();

    const first = await repo.loadMany(ids, executor);
    const queriesForFirst = counter.selects;
    const second = await repo.loadMany(ids, executor);

    expect(queriesForFirst).toBeGreaterThan(0);
    expect(counter.selects).toBe(queriesForFirst);
    expect(second.map((version) => version.id).sort()).toEqual(
      first.map((version) => version.id).sort(),
    );
    expect(second.map((version) => version.definitionJson)).toEqual(
      first.map((version) => version.definitionJson),
    );
  });

  concurrentTest("only the ids not yet cached are queried", async () => {
    const repo = new DrizzlePipelineGraphVersionRepo();
    const [cachedId, missingId] = await insertVersions(projectId, 2);
    if (!cachedId || !missingId) {
      throw new Error("expected two versions");
    }
    await repo.loadMany([cachedId]);
    const { executor, counter } = countingDb();

    const loaded = await repo.loadMany([cachedId, missingId], executor);

    expect(loaded.map((version) => version.id).sort()).toEqual(
      [cachedId, missingId].sort(),
    );
    expect(counter.selects).toBeGreaterThan(0);
    const queriesForMiss = counter.selects;
    await repo.loadMany([cachedId, missingId], executor);
    expect(counter.selects).toBe(queriesForMiss);
  });

  concurrentTest("a read inside a transaction is not cached", async () => {
    const repo = new DrizzlePipelineGraphVersionRepo();
    const ids = await insertVersions(projectId, 1);
    await getDb().transaction(async (tx) => {
      expect(await repo.loadMany(ids, tx)).toHaveLength(1);
    });
    const { executor, counter } = countingDb();

    expect(await repo.loadMany(ids, executor)).toHaveLength(1);
    expect(counter.selects).toBeGreaterThan(0);
  });
});

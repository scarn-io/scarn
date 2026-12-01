import { describe, expect } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  mcpSessionIdDigest,
  randomRelayCapability,
  relayCapabilityDigest,
} from "@/connections/managed-mcp-connection/domain/managed-launch-digests";
import { getDb } from "@/lib/db";
import { concurrentTest } from "tests/utils";
import {
  connectionRepo,
  insertOperation,
  insertTaskRun,
  newLaunch,
  newOperation,
  NOW,
  operationCount,
  repo,
  seed,
  type Seeded,
} from "./drizzle-managed-launch-repo-test-support";

describe("DrizzleManagedLaunchRepo", () => {
  const countOpenRuns = (seeded: Seeded) =>
    repo.countOpenRunsForConnection(seeded.projectId, seeded.connection.id);

  concurrentTest(
    "an upserted launch loads by capability digest and lists as open",
    async () => {
      const seeded = await seed();
      const { capability, launch } = newLaunch(seeded);
      const stored = await repo.upsertOpen(launch, getDb());
      expect(stored.toJSON()).toEqual(launch.toJSON());

      const loaded = await repo.loadByCapabilityDigest(
        relayCapabilityDigest(capability),
      );
      expect(loaded?.toJSON()).toEqual(launch.toJSON());
      expect(loaded?.isAuthorizedBy(seeded.connection)).toBe(true);
      expect(
        await repo.loadByCapabilityDigest(
          relayCapabilityDigest(randomRelayCapability()),
        ),
      ).toBeNull();
      expect(
        (await repo.listOpenForRun(seeded.taskRunId, getDb())).map(
          (row) => row.id,
        ),
      ).toEqual([launch.id]);
    },
  );

  concurrentTest(
    "counts distinct open runs per connection across entries and claims",
    async () => {
      const seeded = await seed();
      expect(await countOpenRuns(seeded)).toBe(0);

      await repo.upsertOpen(newLaunch(seeded, "notion").launch, getDb());
      await repo.upsertOpen(newLaunch(seeded, "notion-2").launch, getDb());
      await repo.upsertOpen(
        newLaunch(seeded, "notion", "claim-b").launch,
        getDb(),
      );
      expect(await countOpenRuns(seeded)).toBe(1);

      const secondRun = {
        ...seeded,
        taskRunId: await insertTaskRun(seeded.projectId),
      };
      await repo.upsertOpen(newLaunch(secondRun).launch, getDb());
      expect(
        await getDb().transaction((tx) =>
          repo.countOpenRunsForConnection(
            seeded.projectId,
            seeded.connection.id,
            tx,
          ),
        ),
      ).toBe(2);
    },
  );

  concurrentTest("closed launch rows do not count as open runs", async () => {
    const seeded = await seed();
    const secondRun = {
      ...seeded,
      taskRunId: await insertTaskRun(seeded.projectId),
    };
    await repo.upsertOpen(newLaunch(seeded).launch, getDb());
    await repo.upsertOpen(newLaunch(secondRun).launch, getDb());
    await repo.closeAllForRun(seeded.taskRunId, NOW, getDb());
    expect(await countOpenRuns(seeded)).toBe(1);

    await repo.closeAllForRun(secondRun.taskRunId, NOW, getDb());
    expect(await countOpenRuns(seeded)).toBe(0);
  });

  concurrentTest(
    "open run counts are scoped to both project and connection",
    async () => {
      const seeded = await seed();
      const other = await seed();
      await repo.upsertOpen(newLaunch(seeded).launch, getDb());
      await repo.upsertOpen(newLaunch(other).launch, getDb());

      expect(await countOpenRuns(seeded)).toBe(1);
      expect(await countOpenRuns(other)).toBe(1);
      expect(
        await repo.countOpenRunsForConnection(
          other.projectId,
          seeded.connection.id,
        ),
      ).toBe(0);
      expect(
        await repo.countOpenRunsForConnection(
          seeded.projectId,
          other.connection.id,
        ),
      ).toBe(0);
    },
  );

  concurrentTest(
    "re-registering under the same claim rotates the capability and keeps the row",
    async () => {
      const seeded = await seed();
      const first = newLaunch(seeded);
      await repo.upsertOpen(first.launch, getDb());
      await repo.saveSessionBinding(
        first.launch.bindSession(mcpSessionIdDigest("session-1")),
      );

      const second = newLaunch(seeded);
      const stored = await repo.upsertOpen(second.launch, getDb());

      expect(stored.id).toBe(first.launch.id);
      expect(stored.capabilityDigest).toEqual(second.launch.capabilityDigest);
      expect(stored.mcpSessionIdDigest).toBeNull();
      expect(
        await repo.loadByCapabilityDigest(
          relayCapabilityDigest(first.capability),
        ),
      ).toBeNull();
    },
  );

  concurrentTest(
    "a later session binding replaces the earlier one, and only while open",
    async () => {
      const seeded = await seed();
      const { capability, launch } = newLaunch(seeded);
      await repo.upsertOpen(launch, getDb());
      const second = mcpSessionIdDigest("session-2");
      expect(
        await repo.saveSessionBinding(
          launch.bindSession(mcpSessionIdDigest("session-1")),
        ),
      ).toBe(true);
      expect(await repo.saveSessionBinding(launch.bindSession(second))).toBe(
        true,
      );
      await repo.closeAllForRun(seeded.taskRunId, NOW, getDb());
      expect(
        await repo.saveSessionBinding(
          launch.bindSession(mcpSessionIdDigest("session-3")),
        ),
      ).toBe(false);
      const loaded = await repo.loadByCapabilityDigest(
        relayCapabilityDigest(capability),
      );
      expect(loaded?.mcpSessionIdDigest).toEqual(second);
    },
  );

  concurrentTest(
    "closeAllForRun closes every open row and blocks new operations",
    async () => {
      const seeded = await seed();
      const notion = newLaunch(seeded, "notion");
      const second = newLaunch(seeded, "notion-2");
      await repo.upsertOpen(notion.launch, getDb());
      await repo.upsertOpen(second.launch, getDb());

      expect(await repo.closeAllForRun(seeded.taskRunId, NOW, getDb())).toBe(2);
      expect(await repo.closeAllForRun(seeded.taskRunId, NOW, getDb())).toBe(0);
      expect(await repo.listOpenForRun(seeded.taskRunId, getDb())).toEqual([]);

      const closed = await repo.loadByCapabilityDigest(
        relayCapabilityDigest(notion.capability),
      );
      expect(closed?.state).toBe("closed");
      expect(closed?.closedAt).toEqual(NOW);
      expect(closed?.isAuthorizedBy(seeded.connection)).toBe(false);
      expect(await insertOperation(newOperation(notion.launch.id))).toBe(false);
      expect(await operationCount(notion.launch.id)).toBe(0);
    },
  );

  concurrentTest(
    "loadForShare reads the connection inside a transaction",
    async () => {
      const seeded = await seed();
      const loaded = await getDb().transaction((tx) =>
        connectionRepo.loadForShare(seeded.projectId, seeded.connection.id, tx),
      );
      expect(loaded?.toJSON()).toEqual(seeded.connection.toJSON());
      expect(
        await getDb().transaction((tx) =>
          connectionRepo.loadForShare(createUuidV7(), seeded.connection.id, tx),
        ),
      ).toBeNull();
    },
  );
});

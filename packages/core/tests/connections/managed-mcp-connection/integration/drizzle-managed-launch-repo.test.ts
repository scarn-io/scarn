import { describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  mcpSessionIdDigest,
  randomRelayCapability,
  relayCapabilityDigest,
} from "@/connections/managed-mcp-connection/domain/managed-launch-digests";
import { getDb } from "@/lib/db";
import {
  connectionRepo,
  insertOperation,
  insertTaskRun,
  newAppServedLaunch,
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

  test(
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

  test(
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

  test("closed launch rows do not count as open runs", async () => {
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

  test(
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

  test(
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

  test(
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

  test(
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

  test(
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

  describe("App-served launches", () => {
    test(
      "round-trips with no connection, and admission finds it with none",
      async () => {
        const seeded = await seed();
        const { capability, launch } = newAppServedLaunch(seeded);
        const stored = await repo.upsertOpen(launch, getDb());
        expect(stored.toJSON()).toEqual(launch.toJSON());
        expect(stored.toJSON()).toMatchObject({
          servedBy: "github_app",
          connectionId: null,
        });

        const admission = await getDb().transaction((tx) =>
          repo.loadAdmission(relayCapabilityDigest(capability), NOW, tx),
        );
        expect(admission?.launch.toJSON()).toEqual(launch.toJSON());
        expect(admission?.connection).toBeNull();
        expect(admission?.run).not.toBeNull();
        expect(await countOpenRuns(seeded)).toBe(0);
      },
    );

    test(
      "admission of a connection-served launch still reads its connection",
      async () => {
        const seeded = await seed();
        const { capability, launch } = newLaunch(seeded);
        await repo.upsertOpen(launch, getDb());

        const admission = await getDb().transaction((tx) =>
          repo.loadAdmission(relayCapabilityDigest(capability), NOW, tx),
        );
        expect(admission?.connection?.id).toBe(seeded.connection.id);
      },
    );

    test(
      "its operations list with no connection, beside a pinned launch's",
      async () => {
        const seeded = await seed();
        const app = await repo.upsertOpen(
          newAppServedLaunch(seeded).launch,
          getDb(),
        );
        const pinned = await repo.upsertOpen(newLaunch(seeded).launch, getDb());
        await insertOperation(newOperation(app.id));
        await insertOperation(newOperation(pinned.id));

        const operations = await getDb().transaction((tx) =>
          repo.lockOperationsForSeal(seeded.taskRunId, tx),
        );
        expect(
          operations
            .map((operation) => ({
              launchConnectionId: operation.launchConnectionId,
              connectionId: operation.connectionId,
            }))
            .sort((a, b) =>
              a.launchConnectionId.localeCompare(b.launchConnectionId),
            ),
        ).toEqual(
          [
            { launchConnectionId: app.id, connectionId: null },
            { launchConnectionId: pinned.id, connectionId: seeded.connection.id },
          ].sort((a, b) =>
            a.launchConnectionId.localeCompare(b.launchConnectionId),
          ),
        );
      },
    );

    test(
      "a row written without served_by reads as connection-served",
      async () => {
        const seeded = await seed();
        const { launch } = newLaunch(seeded);
        const row = launch.toJSON();
        await getDb().execute(sql`
          insert into app.managed_mcp_launch_connections
            (id, project_id, task_run_id, claim_token_digest, entry_key,
             connection_id, generation, grant_id, capability_digest, state, created_at)
          values
            (${row.id}, ${row.projectId}, ${row.taskRunId}, ${row.claimTokenDigest},
             ${row.entryKey}, ${row.connectionId}, ${row.generation}, ${row.grantId},
             ${row.capabilityDigest}, 'open', ${row.createdAt})
        `);

        const [listed] = await repo.listOpenForRun(seeded.taskRunId, getDb());
        expect(listed?.toJSON()).toEqual(launch.toJSON());
        expect(listed?.servedBy).toBe("connection");
      },
    );

    test(
      "the database refuses a connection-served row with no connection",
      async () => {
        const seeded = await seed();
        const row = newAppServedLaunch(seeded).launch.toJSON();
        let failure: unknown = null;
        try {
          await getDb().execute(sql`
            insert into app.managed_mcp_launch_connections
              (id, project_id, task_run_id, claim_token_digest, entry_key,
               served_by, connection_id, generation, capability_digest, state, created_at)
            values
              (${row.id}, ${row.projectId}, ${row.taskRunId}, ${row.claimTokenDigest},
               ${row.entryKey}, 'connection', null, 0, ${row.capabilityDigest}, 'open', ${row.createdAt})
          `);
        } catch (error) {
          failure = error;
        }
        expect(String((failure as { cause?: unknown }).cause ?? failure)).toContain(
          "managed_mcp_launch_connections_served_by_check",
        );
      },
    );
  });
});

import { describe, expect } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import {
  readManagedAuthorityChecks,
  type ReadManagedAuthorityChecksDeps,
} from "@/connections/managed-mcp-connection/application/read-managed-authority-checks";
import {
  ManagedConnectionEntity,
  type ServingManagedConnectionEntity,
} from "@/connections/managed-mcp-connection/domain/managed-connection-entity";
import {
  launchClaimTokenDigest,
  randomRelayCapability,
  relayCapabilityDigest,
} from "@/connections/managed-mcp-connection/domain/managed-launch-digests";
import { ManagedLaunchConnectionEntity } from "@/connections/managed-mcp-connection/domain/managed-launch-connection-entity";
import { ManagedOAuthGrantEntity } from "@/connections/managed-mcp-connection/domain/managed-oauth-grant-entity";
import { managedConnectionDefinitionFromPreset } from "@/connections/managed-mcp-connection/infra/managed-connection-presets";
import type { DbExecutor } from "@/lib/db/db-executor";
import { InvariantViolationError } from "@/lib/errors";
import { concurrentTest } from "tests/utils";

const NOTION_CONNECTION = managedConnectionDefinitionFromPreset("notion");
const T0 = new Date("2026-11-30T10:00:00.000Z");
const tx = {} as DbExecutor;

const failureOf = async (promise: Promise<object>): Promise<object> => {
  try {
    await promise;
  } catch (error) {
    return error as object;
  }
  throw new Error("expected the call to fail");
};

const ciphertext = () => ({
  ciphertext: Buffer.from("ciphertext"),
  iv: Buffer.from("iv"),
  authTag: Buffer.from("tag"),
  keyVersion: 1,
});

const ready = (projectId: UuidV7): ServingManagedConnectionEntity => {
  const grantId = createUuidV7();
  const connection = ManagedConnectionEntity.create({
    projectId,
    ...NOTION_CONNECTION,
    now: T0,
  })
    .startConnect(T0)
    .attachCandidate(grantId, T0)
    .confirmCandidate(grantId, "fingerprint", {
      candidateFingerprint: "fingerprint",
      confirmedByUserId: createUuidV7(),
      now: T0,
    });
  if (connection.state !== "ready") {
    throw new Error("expected ready");
  }
  return connection;
};

const grantOf = (connection: ServingManagedConnectionEntity) =>
  ManagedOAuthGrantEntity.create({
    id: connection.activeGrantId ?? createUuidV7(),
    connectionId: connection.id,
    projectId: connection.projectId,
    clientId: "https://scarn.test/api/oauth/mcp/client-metadata.json",
    issuer: "https://mcp.notion.com",
    resource: "https://mcp.notion.com/mcp",
    credentialVersion: 1,
    encryptedCredentials: ciphertext(),
    encryptedIdentity: ciphertext(),
    grantedScopes: ["default"],
    authorizedAt: T0,
    createdByUserId: createUuidV7(),
  });

const launchFor = (
  taskRunId: UuidV7,
  connection: ServingManagedConnectionEntity,
  entryKey: string,
) =>
  ManagedLaunchConnectionEntity.create({
    projectId: connection.projectId,
    taskRunId,
    claimTokenDigest: launchClaimTokenDigest("claim"),
    entryKey,
    connection,
    capabilityDigest: relayCapabilityDigest(randomRelayCapability()),
    now: T0,
  });

/**
 * Fakes that answer like the Drizzle repos: only what exists, scoped as
 * asked; an empty batch costs no query.
 */
const depsOf = (input: {
  launches: ManagedLaunchConnectionEntity[];
  connections: ManagedConnectionEntity[];
  grants: ManagedOAuthGrantEntity[];
}) => {
  const calls = { connections: [] as UuidV7[][], grants: 0 };
  const deps: ReadManagedAuthorityChecksDeps = {
    managedLaunchRepo: {
      listOpenForRun: () => Promise.resolve(input.launches),
    },
    managedConnectionRepo: {
      loadManyForShare: (projectId, ids) => {
        calls.connections.push([...ids]);
        return Promise.resolve(
          input.connections.filter(
            (connection) =>
              connection.projectId === projectId && ids.includes(connection.id),
          ),
        );
      },
    },
    managedOAuthGrantRepo: {
      findManyByIds: (projectId, refs) => {
        if (refs.length > 0) {
          calls.grants += 1;
        }
        return Promise.resolve(
          input.grants.filter(
            (grant) =>
              grant.projectId === projectId &&
              refs.some(
                (ref) =>
                  ref.grantId === grant.id &&
                  ref.connectionId === grant.connectionId,
              ),
          ),
        );
      },
    },
  };
  return { deps, calls };
};

describe("readManagedAuthorityChecks", () => {
  concurrentTest(
    "reads every connection and serving grant once, and returns checks in launch order",
    async () => {
      const projectId = createUuidV7();
      const taskRunId = createUuidV7();
      const notion = ready(projectId);
      const docs = ready(projectId);
      const gone = ready(projectId);
      const launches = [
        launchFor(taskRunId, docs, "docs"),
        launchFor(taskRunId, notion, "notion"),
        launchFor(taskRunId, gone, "notion-gone"),
        launchFor(taskRunId, notion, "notion-2"),
      ];
      const { deps, calls } = depsOf({
        launches,
        connections: [notion, docs],
        grants: [grantOf(notion), grantOf(docs)],
      });

      const checks = await readManagedAuthorityChecks(
        { id: taskRunId, projectId },
        deps,
        tx,
      );

      expect(calls.connections).toEqual([[notion.id, docs.id, gone.id].sort()]);
      expect(calls.grants).toBe(1);
      expect(
        checks.map((check) => ({
          entryKey: check.launch.entryKey,
          connectionId: check.connection?.id ?? null,
          grantId:
            check.servingGrant === null
              ? null
              : (check.servingGrant as ManagedOAuthGrantEntity).id,
        })),
      ).toEqual([
        {
          entryKey: "docs",
          connectionId: docs.id,
          grantId: docs.activeGrantId,
        },
        {
          entryKey: "notion",
          connectionId: notion.id,
          grantId: notion.activeGrantId,
        },
        { entryKey: "notion-gone", connectionId: null, grantId: null },
        {
          entryKey: "notion-2",
          connectionId: notion.id,
          grantId: notion.activeGrantId,
        },
      ]);
    },
  );

  concurrentTest(
    "a connection that no longer authorizes its launch reads no grant",
    async () => {
      const projectId = createUuidV7();
      const taskRunId = createUuidV7();
      const notion = ready(projectId);
      const launch = launchFor(taskRunId, notion, "notion");
      const disconnected = notion.disconnect(T0);
      const { deps, calls } = depsOf({
        launches: [launch],
        connections: [disconnected],
        grants: [grantOf(notion)],
      });

      const checks = await readManagedAuthorityChecks(
        { id: taskRunId, projectId },
        deps,
        tx,
      );

      expect(checks).toEqual([
        { launch, connection: disconnected, servingGrant: null },
      ]);
      expect(calls.grants).toBe(0);
    },
  );

  concurrentTest(
    "a serving grant that is missing, or belongs to another connection, is an invariant violation",
    async () => {
      const projectId = createUuidV7();
      const taskRunId = createUuidV7();
      const notion = ready(projectId);
      const other = ready(projectId);
      const misplaced = ManagedOAuthGrantEntity.rehydrate({
        ...grantOf(notion).toJSON(),
        connectionId: other.id,
      });

      for (const grants of [[], [misplaced]]) {
        const { deps } = depsOf({
          launches: [launchFor(taskRunId, notion, "notion")],
          connections: [notion, other],
          grants,
        });
        const error = await failureOf(
          readManagedAuthorityChecks({ id: taskRunId, projectId }, deps, tx),
        );
        expect(error).toBeInstanceOf(InvariantViolationError);
        expect(error).toMatchObject({
          message: `Managed connection ${notion.id} serves grant ${String(notion.activeGrantId)}, which is missing`,
        });
      }
    },
  );

  concurrentTest(
    "a run with no open launch reads no connection or grant",
    async () => {
      const { deps, calls } = depsOf({
        launches: [],
        connections: [],
        grants: [],
      });

      expect(
        await readManagedAuthorityChecks(
          { id: createUuidV7(), projectId: createUuidV7() },
          deps,
          tx,
        ),
      ).toEqual([]);
      expect(calls).toEqual({ connections: [], grants: 0 });
    },
  );
});

describe("readManagedAuthorityChecks with App-served launches", () => {
  const appServed = (projectId: UuidV7, taskRunId: UuidV7, entryKey: string) =>
    ManagedLaunchConnectionEntity.createAppServed({
      projectId,
      taskRunId,
      claimTokenDigest: launchClaimTokenDigest("claim"),
      entryKey,
      capabilityDigest: relayCapabilityDigest(randomRelayCapability()),
      now: T0,
    });

  concurrentTest("a run with only App-served launches loads no connection or grant", async () => {
    const projectId = createUuidV7();
    const taskRunId = createUuidV7();
    const launch = appServed(projectId, taskRunId, "gh");
    const { deps, calls } = depsOf({
      launches: [launch],
      connections: [],
      grants: [],
    });

    const checks = await readManagedAuthorityChecks(
      { id: taskRunId, projectId },
      deps,
      tx,
    );

    expect(calls).toEqual({ connections: [], grants: 0 });
    expect(checks).toEqual([{ launch, connection: null, servingGrant: null }]);
  });

  concurrentTest("mixed launches load only the pinned connections", async () => {
    const projectId = createUuidV7();
    const taskRunId = createUuidV7();
    const notion = ready(projectId);
    const app = appServed(projectId, taskRunId, "gh");
    const pinned = launchFor(taskRunId, notion, "notion");
    const { deps, calls } = depsOf({
      launches: [app, pinned],
      connections: [notion],
      grants: [grantOf(notion)],
    });

    const checks = await readManagedAuthorityChecks(
      { id: taskRunId, projectId },
      deps,
      tx,
    );

    expect(calls.connections).toEqual([[notion.id]]);
    expect(checks.map((check) => check.connection?.id ?? null)).toEqual([
      null,
      notion.id,
    ]);
    expect(checks[1]?.servingGrant).not.toBeNull();
  });
});

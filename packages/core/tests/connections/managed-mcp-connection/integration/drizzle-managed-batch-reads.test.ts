import { describe, expect } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import {
  ManagedConnectionEntity,
  type ServingManagedConnectionEntity,
} from "@/connections/managed-mcp-connection/domain/managed-connection-entity";
import { ManagedOAuthGrantEntity } from "@/connections/managed-mcp-connection/domain/managed-oauth-grant-entity";
import { DrizzleManagedConnectionRepo } from "@/connections/managed-mcp-connection/infra/drizzle-managed-connection-repo";
import { DrizzleManagedOAuthGrantRepo } from "@/connections/managed-mcp-connection/infra/drizzle-managed-oauth-grant-repo";
import { managedConnectionDefinitionFromPreset } from "@/connections/managed-mcp-connection/infra/managed-connection-presets";
import { getDb } from "@/lib/db";
import { projects } from "@/lib/db/schema";
import { concurrentTest } from "tests/utils";

const NOTION_CONNECTION = managedConnectionDefinitionFromPreset("notion");

const NOW = new Date("2026-11-30T12:00:00.000Z");

const ciphertext = () => ({
  ciphertext: Buffer.from("ciphertext"),
  iv: Buffer.from("iv"),
  authTag: Buffer.from("tag"),
  keyVersion: 1,
});

/**
 * The batch reads the authority fence makes: every connection a run's
 * launches pinned, `FOR SHARE` in ID order, and every serving grant, each
 * scoped to its project and connection as the single-row reads are.
 */
describe("drizzle managed connection batch reads", () => {
  const connectionRepo = new DrizzleManagedConnectionRepo();
  const grantRepo = new DrizzleManagedOAuthGrantRepo();

  const createProject = async (): Promise<UuidV7> => {
    const projectId = createUuidV7();
    await getDb()
      .insert(projects)
      .values({
        id: projectId,
        name: "Managed batch reads project",
        slug: `managed-batch-reads-${crypto.randomUUID()}`,
        gitUrl: "https://github.com/example/test-project.git",
        createdByUserId: createUuidV7(),
        orgId: createUuidV7(),
      });
    return projectId;
  };

  const grantIdOf = (connection: ServingManagedConnectionEntity): UuidV7 => {
    if (connection.activeGrantId === null) {
      throw new Error("expected an OAuth connection");
    }
    return connection.activeGrantId;
  };

  /** A ready connection named `name` in the project, serving its own grant. */
  const readyConnection = async (
    projectId: UuidV7,
    name: string,
  ): Promise<ServingManagedConnectionEntity> => {
    const connecting = ManagedConnectionEntity.create({
      projectId,
      ...NOTION_CONNECTION,
      name,
      server: {
        ...NOTION_CONNECTION.server,
        resource: `https://mcp.notion.com/mcp/${name}`,
      },
      now: NOW,
    }).startConnect(NOW);
    await connectionRepo.insert(connecting);
    const grant = ManagedOAuthGrantEntity.create({
      id: createUuidV7(),
      connectionId: connecting.id,
      projectId,
      clientId: "https://scarn.test/api/oauth/mcp/client-metadata.json",
      issuer: "https://mcp.notion.com",
      resource: connecting.server.resource,
      credentialVersion: 1,
      encryptedCredentials: ciphertext(),
      encryptedIdentity: ciphertext(),
      grantedScopes: ["default"],
      authorizedAt: NOW,
      createdByUserId: createUuidV7(),
    });
    await grantRepo.insert(grant);
    const awaiting = connecting.attachCandidate(grant.id, NOW);
    await connectionRepo.saveIfVersion(awaiting, connecting.version);
    const ready = awaiting.confirmCandidate(grant.id, "fp", {
      candidateFingerprint: "fp",
      confirmedByUserId: createUuidV7(),
      now: NOW,
    });
    await connectionRepo.saveIfVersion(ready, awaiting.version);
    return ready as ServingManagedConnectionEntity;
  };

  concurrentTest(
    "loadManyForShare reads the project's connections in ID order and leaves out the rest",
    async () => {
      const projectId = await createProject();
      const first = await readyConnection(projectId, "notion-a");
      const second = await readyConnection(projectId, "notion-b");
      const elsewhere = await readyConnection(await createProject(), "notion");

      const loaded = await getDb().transaction((tx) =>
        connectionRepo.loadManyForShare(
          projectId,
          [second.id, elsewhere.id, first.id, createUuidV7()],
          tx,
        ),
      );

      expect(loaded.map((connection) => connection.toJSON())).toEqual(
        [first, second]
          .sort((a, b) => a.id.localeCompare(b.id))
          .map((connection) => connection.toJSON()),
      );
      expect(
        await getDb().transaction((tx) =>
          connectionRepo.loadManyForShare(projectId, [], tx),
        ),
      ).toEqual([]);
    },
  );

  concurrentTest(
    "findManyByIds reads each grant only through the connection it is named with",
    async () => {
      const projectId = await createProject();
      const first = await readyConnection(projectId, "notion-a");
      const second = await readyConnection(projectId, "notion-b");
      const elsewhere = await readyConnection(await createProject(), "notion");

      const found = await grantRepo.findManyByIds(projectId, [
        { connectionId: first.id, grantId: grantIdOf(first) },
        { connectionId: second.id, grantId: grantIdOf(second) },
        { connectionId: first.id, grantId: grantIdOf(second) },
        { connectionId: elsewhere.id, grantId: grantIdOf(elsewhere) },
      ]);

      const byId = (a: { id: string }, b: { id: string }) =>
        a.id.localeCompare(b.id);
      const expected = await Promise.all(
        [first, second].map(async (connection) => {
          const grant = await grantRepo.findById(
            projectId,
            connection.id,
            grantIdOf(connection),
          );
          if (!grant) {
            throw new Error("expected the serving grant");
          }
          return grant.toJSON();
        }),
      );
      expect(found.map((grant) => grant.toJSON()).sort(byId)).toEqual(
        expected.sort(byId),
      );
      expect(await grantRepo.findManyByIds(projectId, [])).toEqual([]);
    },
  );
});

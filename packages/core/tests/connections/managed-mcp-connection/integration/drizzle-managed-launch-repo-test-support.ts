import { sql } from "drizzle-orm";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import {
  ManagedConnectionEntity,
  type ServingManagedConnectionEntity,
} from "@/connections/managed-mcp-connection/domain/managed-connection-entity";
import {
  createManagedOperation,
  ManagedLaunchConnectionEntity,
  type ManagedOperation,
} from "@/connections/managed-mcp-connection/domain/managed-launch-connection-entity";
import {
  launchClaimTokenDigest,
  randomRelayCapability,
  relayCapabilityDigest,
} from "@/connections/managed-mcp-connection/domain/managed-launch-digests";
import { ManagedOAuthGrantEntity } from "@/connections/managed-mcp-connection/domain/managed-oauth-grant-entity";
import { DrizzleManagedConnectionRepo } from "@/connections/managed-mcp-connection/infra/drizzle-managed-connection-repo";
import { DrizzleManagedLaunchRepo } from "@/connections/managed-mcp-connection/infra/drizzle-managed-launch-repo";
import { DrizzleManagedOAuthGrantRepo } from "@/connections/managed-mcp-connection/infra/drizzle-managed-oauth-grant-repo";
import { managedConnectionDefinitionFromPreset } from "@/connections/managed-mcp-connection/infra/managed-connection-presets";
import { getDb } from "@/lib/db";

const NOTION_CONNECTION = managedConnectionDefinitionFromPreset("notion");

export const NOW = new Date("2026-11-18T12:00:00.000Z");
export const DEADLINE = new Date("2026-11-18T12:04:05.000Z");

const ciphertext = () => ({
  ciphertext: Buffer.from("ciphertext"),
  iv: Buffer.from("iv"),
  authTag: Buffer.from("tag"),
  keyVersion: 1,
});

const insertProject = async (): Promise<UuidV7> => {
  const projectId = createUuidV7();
  await getDb().execute(sql`
    INSERT INTO "app"."projects"
      ("id", "name", "slug", "git_url", "created_by_user_id", "org_id")
    VALUES
      (${projectId}, 'Managed launch repo project',
       ${`managed-launch-repo-${projectId}`},
       'https://github.com/example/managed-launch.git',
       ${createUuidV7()}, ${createUuidV7()})
  `);
  return projectId;
};

export const insertTaskRun = async (projectId: UuidV7): Promise<UuidV7> => {
  const workItemId = createUuidV7();
  const taskId = createUuidV7();
  const taskRunId = createUuidV7();
  await getDb().execute(sql`
    INSERT INTO "app"."work_items"
      ("id", "project_id", "platform", "platform_key", "title")
    VALUES
      (${workItemId}, ${projectId}, 'github', ${`issue-${workItemId}`},
       'Managed launch item')
  `);
  await getDb().execute(sql`
    INSERT INTO "app"."tasks"
      ("id", "project_id", "work_item_id", "kind", "prompt", "status",
       "schema_version")
    VALUES
      (${taskId}, ${projectId}, ${workItemId}, 'agent', 'Do the thing',
       'queued', 1)
  `);
  await getDb().execute(sql`
    INSERT INTO "app"."task_runs"
      ("id", "task_id", "project_id", "work_item_id",
       "turn", "attempt", "status")
    VALUES
      (${taskRunId}, ${taskId}, ${projectId}, ${workItemId},
        1, 1, 'pending')
  `);
  return taskRunId;
};

export const connectionRepo = new DrizzleManagedConnectionRepo();
const grantRepo = new DrizzleManagedOAuthGrantRepo();
export const repo = new DrizzleManagedLaunchRepo();

/** A project with a ready Notion connection and one run. */
export const seed = async () => {
  const projectId = await insertProject();
  const taskRunId = await insertTaskRun(projectId);
  const connecting = ManagedConnectionEntity.create({
    projectId,
    ...NOTION_CONNECTION,
    now: NOW,
  }).startConnect(NOW);
  await connectionRepo.insert(connecting);
  const grant = ManagedOAuthGrantEntity.create({
    id: createUuidV7(),
    connectionId: connecting.id,
    projectId,
    clientId: "https://scarn.test/api/oauth/mcp/client-metadata.json",
    issuer: "https://mcp.notion.com",
    resource: "https://mcp.notion.com/mcp",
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
  return {
    projectId,
    taskRunId,
    connection: ready as ServingManagedConnectionEntity,
  };
};

export type Seeded = Awaited<ReturnType<typeof seed>>;

export const newLaunch = (
  seeded: Seeded,
  entryKey = "notion",
  claimToken = "claim-a",
) => {
  const capability = randomRelayCapability();
  return {
    capability,
    launch: ManagedLaunchConnectionEntity.create({
      projectId: seeded.projectId,
      taskRunId: seeded.taskRunId,
      claimTokenDigest: launchClaimTokenDigest(claimToken),
      entryKey,
      connection: seeded.connection,
      capabilityDigest: relayCapabilityDigest(capability),
      now: NOW,
    }),
  };
};

/** A launch of `seeded`'s run served by the project's GitHub App. */
export const newAppServedLaunch = (
  seeded: Seeded,
  entryKey = "gh",
  claimToken = "claim-a",
) => {
  const capability = randomRelayCapability();
  return {
    capability,
    launch: ManagedLaunchConnectionEntity.createAppServed({
      projectId: seeded.projectId,
      taskRunId: seeded.taskRunId,
      claimTokenDigest: launchClaimTokenDigest(claimToken),
      entryKey,
      capabilityDigest: relayCapabilityDigest(capability),
      now: NOW,
    }),
  };
};

export const newOperation = (launchConnectionId: UuidV7) =>
  createManagedOperation({
    launchConnectionId,
    startedAt: NOW,
    deadlineAt: DEADLINE,
  });

export const insertOperation = (operation: ManagedOperation) =>
  getDb().transaction((tx) => repo.insertOperation(operation, tx));

export const operationCount = async (launchConnectionId: UuidV7) => {
  const result = await getDb().execute<{ value: number }>(sql`
    SELECT count(*)::int AS value FROM "app"."managed_mcp_operations"
    WHERE "launch_connection_id" = ${launchConnectionId}
  `);
  return result.rows[0]?.value;
};

/**
 * Replays the channel cleanup against the complete previous core schema in
 * a scratch database, preserving supported deliveries byte-for-byte.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { getTestDatabaseUrl } from "@scarn/local-dev/test-db";
import pg from "pg";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  findMigrationStatement,
  migrationStatements,
} from "tests/lib/db/core-migrations";

const target = findMigrationStatement('DROP TABLE "app"."notification_rules"');
const databaseName = `notification_channels_${crypto.randomUUID().replaceAll("-", "")}`;
let admin: pg.Client | undefined;
let db: pg.Client;
let databaseCreated = false;

const applyAll = async (statements: string[]) => {
  for (const statement of statements) {
    await db.query(statement);
  }
};

beforeAll(async () => {
  const url = new URL(await getTestDatabaseUrl());
  admin = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  databaseCreated = true;
  url.pathname = `/${databaseName}`;
  db = new pg.Client({ connectionString: url.toString() });
  await db.connect();
  for (const folder of target.earlierFolders) {
    await applyAll(migrationStatements(folder));
  }
}, 60_000);

afterAll(async () => {
  if (databaseCreated) await db.end();
  if (admin) {
    if (databaseCreated) {
      await admin.query(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
    }
    await admin.end();
  }
});

describe("remove notification channels migration", () => {
  test("deletes legacy deliveries and rules while retaining supported delivery data", async () => {
    const projectId = createUuidV7();
    await db.query(
      `INSERT INTO app.projects (id, name, slug, git_url, created_by_user_id, org_id)
       VALUES ($1, 'Migration', 'migration', 'https://example.com/repo.git', $2, $3)`,
      [projectId, createUuidV7(), createUuidV7()],
    );
    const statuses = ["pending", "sent", "failed", "suppressed"];
    for (const status of statuses) {
      const notificationId = createUuidV7();
      await db.query(
        `INSERT INTO app.user_notifications
           (id, project_id, kind, audience, title, body, source, created_at, updated_at)
         VALUES ($1, $2, 'status_update', 'project_admins', 'Migration', 'Body', 'system', now(), now())`,
        [notificationId, projectId],
      );
      const channels = ["in_app", "work_item_platform_comment"];
      if (status === "failed" || status === "suppressed") {
        channels.push("email", "slack");
      }
      for (const channel of channels) {
        await db.query(
          `INSERT INTO app.notification_deliveries
             (id, notification_id, channel, status, suppression_reason,
              external_url, external_id, artifact_resolution_json, created_at, sent_at)
           VALUES ($1, $2, $3, $4, $5, 'https://example.com/comment', 'external-id',
                   '{"migration":"preserve"}', now(), $6)`,
          [
            createUuidV7(),
            notificationId,
            channel,
            status,
            status === "suppressed" ? "legacy-policy" : null,
            status === "sent" ? new Date("2026-12-01T00:00:00Z") : null,
          ],
        );
      }
    }
    for (const channel of [
      "in_app",
      "work_item_platform_comment",
      "email",
      "slack",
    ]) {
      await db.query(
        `INSERT INTO app.notification_rules
           (id, project_id, kind, channel, conditions_json, created_at, updated_at)
         VALUES ($1, $2, 'status_update', $3, '{}', now(), now())`,
        [createUuidV7(), projectId, channel],
      );
    }
    const supportedBefore = (
      await db.query(
        `SELECT * FROM app.notification_deliveries
         WHERE channel IN ('in_app', 'work_item_platform_comment') ORDER BY id`,
      )
    ).rows;
    expect(supportedBefore).toHaveLength(8);
    expect(
      (await db.query("SELECT * FROM app.notification_deliveries")).rows,
    ).toHaveLength(12);

    await db.query("BEGIN");
    try {
      await applyAll(target.statements);
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }

    expect(
      (await db.query("SELECT * FROM app.notification_deliveries ORDER BY id"))
        .rows,
    ).toEqual(supportedBefore);
    expect(
      (await db.query("SELECT to_regclass('app.notification_rules') AS rules"))
        .rows,
    ).toEqual([{ rules: null }]);
    expect(
      (
        await db.query(
          `SELECT enumlabel FROM pg_enum
           WHERE enumtypid = 'notification_channel'::regtype ORDER BY enumsortorder`,
        )
      ).rows,
    ).toEqual([
      { enumlabel: "in_app" },
      { enumlabel: "work_item_platform_comment" },
    ]);
    expect(
      (
        await db.query(
          "SELECT to_regtype('notification_channel_old') AS old_type",
        )
      ).rows,
    ).toEqual([{ old_type: null }]);
    for (const channel of ["email", "slack"]) {
      let rejection: Error | undefined;
      try {
        await db.query("SELECT $1::notification_channel", [channel]);
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        rejection = error;
      }
      expect(rejection?.message).toContain(
        "invalid input value for enum notification_channel",
      );
    }
  });
});

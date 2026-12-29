import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { getTestDatabaseUrl } from "@scarn/local-dev/test-db";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { relations } from "@/lib/db/relations";
import { SlackInboundEventTestRepo } from "tests/integrations/support/slack-inbound-event-repo";
import { readStoredInboundEventPayload } from "@/integrations/inbound-events/contracts/inbound-event-payload-stored";
import {
  coreMigrationFolders,
  findMigrationStatement,
  migrationStatements,
} from "tests/lib/db/core-migrations";
import v1 from "../fixtures/v1-app-mention.json";
import v2 from "../fixtures/v2-app-mention.json";

const target = findMigrationStatement('RENAME TO "inbound_events"');
const databaseName = `inbound_migration_${crypto.randomUUID().replaceAll("-", "")}`;
let admin: pg.Client | undefined;
let db: pg.Client;
let pool: pg.Pool;
let databaseCreated = false;

beforeAll(async () => {
  const url = new URL(await getTestDatabaseUrl());
  admin = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  databaseCreated = true;
  url.pathname = `/${databaseName}`;
  db = new pg.Client({ connectionString: url.toString() });
  pool = new pg.Pool({ connectionString: url.toString() });
  await db.connect();
  for (const folder of target.earlierFolders) {
    for (const statement of migrationStatements(folder))
      await db.query(statement);
  }
}, 60_000);

afterAll(async () => {
  if (databaseCreated) {
    await pool.end();
    await db.end();
  }
  if (admin) {
    if (databaseCreated)
      await admin.query(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
    await admin.end();
  }
});

describe("shared inbound inbox migration", () => {
  test("atomically upgrades v1 metadata, preserves outcomes and matches, scopes dedupe, cascades dispatches", async () => {
    const id = createUuidV7();
    const eventId = `Ev${id}`;
    const receivedId = createUuidV7();
    await db.query(
      `INSERT INTO app.github_installations (id, installation_id)
       VALUES ($1, 'existing-installation')`,
      [createUuidV7()],
    );
    await db.query(
      `INSERT INTO app.slack_inbound_events
        (id, event_id, team_id, slack_user_id, sender_name, type, schema_version,
         payload_json, status, reason, also_matched, received_at, processed_at)
       VALUES ($1, $2, 'T0EXAMPLE', 'U0EXAMPLE2', 'Example Sender', 'app_mention',
         1, $3, 'started', NULL, ARRAY['other/answer', 'third/triage'], now(), now()),
         ($4, 'EvReceived', 'T0EXAMPLE', NULL, NULL, 'app_mention', 1, $3,
          'received', NULL, NULL, now(), NULL)`,
      [id, eventId, v1.payloadJson, receivedId],
    );
    const outcomes = [
      { status: "followed_up", reason: null, reads: "ignored" },
      { status: "ignored", reason: "run_held", reads: "ignored" },
      { status: "ignored", reason: "no_rule", reads: "ignored" },
      { status: "rejected", reason: "not_installed", reads: "rejected" },
      { status: "failed", reason: "unreadable", reads: "failed" },
    ] as const;
    for (const [position, outcome] of outcomes.entries()) {
      await db.query(
        `INSERT INTO app.slack_inbound_events
         (id, event_id, team_id, type, schema_version, payload_json, status, reason, received_at, processed_at)
         VALUES ($1, $2, 'T0EXAMPLE', 'app_mention', 1, $3, $4, $5, now(), now())`,
        [
          createUuidV7(),
          `EvOutcome${String(position)}`,
          v1.payloadJson,
          outcome.status,
          outcome.reason,
        ],
      );
    }
    await db.query("BEGIN");
    try {
      for (const statement of target.statements) await db.query(statement);
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
    for (const folder of coreMigrationFolders().filter(
      (folder) => folder > target.folder,
    )) {
      for (const statement of migrationStatements(folder))
        await db.query(statement);
    }
    expect(
      (
        await db.query(
          `SELECT schema_version, grants_json FROM app.github_installations
           WHERE installation_id = 'existing-installation'`,
        )
      ).rows,
    ).toEqual([{ schema_version: 1, grants_json: null }]);
    expect(
      (
        await db.query(
          `SELECT column_default FROM information_schema.columns
           WHERE table_schema = 'app' AND table_name = 'github_installations'
             AND column_name = 'schema_version'`,
        )
      ).rows,
    ).toEqual([{ column_default: null }]);
    const executor = drizzle({ client: pool, relations });
    const repo = new SlackInboundEventTestRepo();
    for (const [position, outcome] of outcomes.entries()) {
      expect(
        await repo.findByEventId(`EvOutcome${String(position)}`, executor),
      ).toMatchObject({
        status: outcome.reads,
        reason: outcome.reason,
      });
    }
    const event = await repo.findByEventId(eventId, executor);
    expect(event).toMatchObject({
      id,
      eventId,
      teamId: "T0EXAMPLE",
      status: "started",
      payload: v1.payloadJson,
    });
    const stored = await db.query<{
      source: string;
      schema_version: number;
      payload_json: unknown;
      status: string;
    }>(`SELECT * FROM app.inbound_events WHERE id = $1`, [id]);
    const row = stored.rows[0];
    if (!row) throw new Error("Missing migrated row");
    expect(row.status).toBe("processed");
    expect(row.schema_version).toBe(2);
    expect(
      readStoredInboundEventPayload(row.schema_version, {
        source: row.source,
        payloadJson: row.payload_json,
      }),
    ).toEqual({
      success: true,
      value: { source: "slack", payload: v2.payloadJson },
    });
    const dispatches = await db.query<{
      rule_key: string | null;
      outcome: string;
      reason: string | null;
    }>(
      `SELECT rule_key, outcome, reason FROM app.inbound_event_dispatches
       WHERE inbound_event_id = $1 ORDER BY created_at`,
      [id],
    );
    expect(dispatches.rows).toEqual([
      { rule_key: null, outcome: "started", reason: null },
      {
        rule_key: "other/answer",
        outcome: "skipped",
        reason: "not_first_match",
      },
      {
        rule_key: "third/triage",
        outcome: "skipped",
        reason: "not_first_match",
      },
    ]);
    expect((await repo.findByEventId("EvReceived", executor))?.status).toBe(
      "received",
    );
    expect(
      (
        await db.query(
          `SELECT * FROM app.inbound_event_dispatches WHERE inbound_event_id = $1`,
          [receivedId],
        )
      ).rowCount,
    ).toBe(0);
    const githubId = createUuidV7();
    await db.query(
      `INSERT INTO app.inbound_events
       (id, source, external_id, type, schema_version, payload_json, received_at)
       VALUES ($1, 'github', $2, 'issues', 1, '{}', now())`,
      [githubId, eventId],
    );
    await expect(
      db.query(
        `INSERT INTO app.inbound_events
       (id, source, external_id, type, schema_version, payload_json, received_at)
       VALUES ($1, 'slack', $2, 'app_mention', 2, $3, now())`,
        [createUuidV7(), eventId, v2.payloadJson],
      ),
    ).rejects.toThrow();
    expect((await repo.findByEventId(eventId, executor))?.id).toBe(id);
    const columns = (
      await db.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'app' AND table_name = 'inbound_events'`,
      )
    ).rows.map((column) => column.column_name);
    for (const removed of [
      "event_id",
      "team_id",
      "slack_user_id",
      "sender_name",
      "also_matched",
      "task_id",
      "pipeline_run_id",
    ]) {
      expect(columns).not.toContain(removed);
    }
    await db.query(`DELETE FROM app.inbound_events WHERE id = $1`, [id]);
    expect(
      (
        await db.query(
          `SELECT * FROM app.inbound_event_dispatches WHERE inbound_event_id = $1`,
          [id],
        )
      ).rowCount,
    ).toBe(0);
    const cutoff = new Date(Date.now() + 60_000);
    expect(await repo.listStaleReceivedIds(cutoff, 10, executor)).toEqual([
      receivedId,
    ]);
    expect(await repo.deleteReceivedBefore(cutoff, 10, executor)).toBe(
      1 + outcomes.length,
    );
    expect(
      (
        await db.query(`SELECT status FROM app.inbound_events WHERE id = $1`, [
          githubId,
        ])
      ).rows,
    ).toEqual([{ status: "received" }]);
  });
});

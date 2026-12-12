import { afterEach, describe, expect, test } from "bun:test";
import { eq, inArray, sql } from "drizzle-orm";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import type { InboundEventAdapter } from "@/integrations/inbound-events/application/inbound-event-adapter";
import type { StoredInboundEvent } from "@/integrations/inbound-events/application/inbound-event-repo";
import { processInboundEvent } from "@/integrations/inbound-events/application/process-inbound-event";
import { DrizzleInboundEventRepo } from "@/integrations/inbound-events/infra/drizzle-inbound-event-repo";
import { getDb } from "@/lib/db";
import {
  inboundEvents,
  inboundEventDispatches,
  projects,
} from "@/lib/db/schema";
import { fixedTimeProvider } from "tests/utils";

const repo = new DrizzleInboundEventRepo();
const now = new Date("1992-04-01T00:00:00Z");
const eventIds: UuidV7[] = [];
const projectIds: UuidV7[] = [];
const event = (source: string): StoredInboundEvent => {
  const id = createUuidV7();
  eventIds.push(id);
  return {
    id,
    source,
    externalId: createUuidV7(),
    type: "test.delivery",
    schemaVersion: 1,
    payloadJson: {},
    status: "received",
    reason: null,
    receivedAt: now,
    processedAt: null,
  };
};
afterEach(async () => {
  if (eventIds.length)
    await getDb()
      .delete(inboundEvents)
      .where(inArray(inboundEvents.id, eventIds.splice(0)));
  if (projectIds.length)
    await getDb()
      .delete(projects)
      .where(inArray(projects.id, projectIds.splice(0)));
});
const adapter = (
  overrides: Partial<InboundEventAdapter<StoredInboundEvent>> = {},
): InboundEventAdapter<StoredInboundEvent> => ({
  source: "github",
  read: (row) => ({ success: true, value: row }),
  process: () => Promise.resolve({ status: "processed", reason: null }),
  ...overrides,
});
const process = (
  row: StoredInboundEvent,
  provider: InboundEventAdapter<StoredInboundEvent>,
) =>
  processInboundEvent(row.id, {
    inboundEventRepo: repo,
    adapter: provider,
    transaction: (run) =>
      getDb().transaction(async (tx) => {
        await tx.execute(sql`set local statement_timeout = '2s'`);
        return run(tx);
      }),
    timeProvider: fixedTimeProvider(now),
  });
const stored = async (id: UuidV7) =>
  (
    await getDb().select().from(inboundEvents).where(eq(inboundEvents.id, id))
  )[0];
const dispatches = (id: UuidV7) =>
  getDb()
    .select()
    .from(inboundEventDispatches)
    .where(eq(inboundEventDispatches.inboundEventId, id));

describe("shared inbound durable failed-dispatch retry", () => {
  test("re-reads committed decisions after a transaction runner reports a post-commit error", async () => {
    const row = event("github");
    const projectId = createUuidV7();
    projectIds.push(projectId);
    await getDb()
      .insert(projects)
      .values({
        id: projectId,
        name: "Post-commit retry",
        slug: `post-commit-${projectId}`,
        gitUrl: "https://github.com/example/test.git",
        createdByUserId: createUuidV7(),
        orgId: createUuidV7(),
      });
    await repo.insertIfNew(row);
    let calls = 0;
    let failAfterCommit = true;
    expect(
      await processInboundEvent(row.id, {
        inboundEventRepo: repo,
        timeProvider: fixedTimeProvider(now),
        transaction: async (run) => {
          const result = await getDb().transaction(run);
          if (
            failAfterCommit &&
            typeof result === "object" &&
            result !== null &&
            "outcome" in result
          ) {
            failAfterCommit = false;
            throw new Error("transaction already committed");
          }
          return result;
        },
        adapter: adapter({
          retryDispatch: {
            reason: "retryable_dispatch",
            classify: () => "retryable_dispatch",
          },
          process: async (_event, context) => {
            const result = await context.dispatch(
              { projectId, automationId: null, ruleKey: "committed" },
              () => {
                calls += 1;
                return Promise.resolve({
                  outcome: "started",
                  reason: null,
                  taskId: null,
                  pipelineRunId: null,
                });
              },
            );
            expect(result.outcome).toBe("started");
            return { status: "processed", reason: null };
          },
        }),
      }),
    ).toBe("processed");
    expect(calls).toBe(1);
    expect(await dispatches(row.id)).toMatchObject([
      { outcome: "started", reason: null },
    ]);
    expect(await dispatches(row.id)).toHaveLength(1);
  });

  test("rolls back failed effects and selectively replaces retryable rows after an adapter crash", async () => {
    const row = event("github");
    const projectId = createUuidV7();
    projectIds.push(projectId);
    await getDb()
      .insert(projects)
      .values({
        id: projectId,
        name: "Before",
        slug: `retry-${projectId}`,
        gitUrl: "https://github.com/example/test.git",
        createdByUserId: createUuidV7(),
        orgId: createUuidV7(),
      });
    await repo.insertIfNew(row);
    let attempt = 0;
    const visited: string[] = [];
    const provider = adapter({
      retryDispatch: {
        reason: "retryable_dispatch",
        classify: () => "retryable_dispatch",
      },
      process: async (_event, context) => {
        for (const ruleKey of ["success", "permanent", "transient"]) {
          await context.dispatch(
            { projectId, automationId: null, ruleKey },
            async (tx) => {
              visited.push(ruleKey);
              if (ruleKey === "permanent") {
                return {
                  outcome: "failed",
                  reason: "permanent_rejection",
                  taskId: null,
                  pipelineRunId: null,
                };
              }
              if (ruleKey === "transient") {
                await tx
                  .update(projects)
                  .set({ name: attempt === 0 ? "rollback" : "retried" })
                  .where(eq(projects.id, projectId));
                if (attempt === 0)
                  throw new Error("transient failure after effects");
              }
              return {
                outcome: "started",
                reason: null,
                taskId: null,
                pipelineRunId: null,
              };
            },
          );
        }
        if (attempt === 0) throw new Error("crash after durable decisions");
        return { status: "processed", reason: null };
      },
    });
    let failure: unknown;
    try {
      await process(row, provider);
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({ message: "crash after durable decisions" });
    expect(await stored(row.id)).toMatchObject({ status: "received" });
    const before = await dispatches(row.id);
    expect(before).toHaveLength(3);
    expect(
      before.find((dispatch) => dispatch.ruleKey === "transient"),
    ).toMatchObject({ outcome: "failed", reason: "retryable_dispatch" });
    expect(
      (
        await getDb().select().from(projects).where(eq(projects.id, projectId))
      )[0]?.name,
    ).toBe("Before");
    attempt += 1;
    expect(await process(row, provider)).toBe("processed");
    const after = await dispatches(row.id);
    expect(after).toHaveLength(3);
    expect(after.map((dispatch) => dispatch.id).sort()).toEqual(
      before.map((dispatch) => dispatch.id).sort(),
    );
    expect(
      after.find((dispatch) => dispatch.ruleKey === "transient"),
    ).toMatchObject({ outcome: "started", reason: null });
    expect(
      after.find((dispatch) => dispatch.ruleKey === "permanent"),
    ).toMatchObject({ outcome: "failed", reason: "permanent_rejection" });
    expect(visited).toEqual(["success", "permanent", "transient", "transient"]);
    expect(
      (
        await getDb().select().from(projects).where(eq(projects.id, projectId))
      )[0]?.name,
    ).toBe("retried");
  });

  test("only recognized GitHub failures are sweepable, never terminal GitHub or failed Slack", async () => {
    const retryable = {
      ...event("github"),
      status: "failed" as const,
      reason: "retryable_dispatch",
    };
    const permanent = {
      ...event("github"),
      status: "failed" as const,
      reason: "ARGS_TOO_LARGE",
    };
    const slack = {
      ...event("slack"),
      status: "failed" as const,
      reason: "retryable_dispatch",
    };
    for (const row of [retryable, permanent, slack])
      await repo.insertIfNew(row);
    const stale = await repo.listStaleReceivedIds(new Date(), 10000);
    expect(stale).toContain(retryable.id);
    expect(stale).not.toContain(permanent.id);
    expect(stale).not.toContain(slack.id);
    expect(await process(permanent, adapter())).toBe("skipped");
    expect(await process(slack, adapter({ source: "slack" }))).toBe("skipped");
    expect(await process(retryable, adapter())).toBe("processed");
    expect(await stored(retryable.id)).toMatchObject({
      status: "processed",
      reason: null,
    });
  });
});

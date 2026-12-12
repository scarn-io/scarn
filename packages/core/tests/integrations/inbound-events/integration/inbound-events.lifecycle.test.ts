import { describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import type { InboundEventAdapter } from "@/integrations/inbound-events/application/inbound-event-adapter";
import type { StoredInboundEvent } from "@/integrations/inbound-events/application/inbound-event-repo";
import { processInboundEvent } from "@/integrations/inbound-events/application/process-inbound-event";
import { DrizzleInboundEventRepo } from "@/integrations/inbound-events/infra/drizzle-inbound-event-repo";
import { getDb } from "@/lib/db";
import { inboundEvents, inboundEventDispatches, projects } from "@/lib/db/schema";
import { fixedTimeProvider } from "tests/utils";

const repo = new DrizzleInboundEventRepo();
const now = new Date("1992-04-01T00:00:00Z");
const timeProvider = fixedTimeProvider(now);

const event = (source = `test-${createUuidV7()}`): StoredInboundEvent => ({
  id: createUuidV7(),
  source,
  externalId: createUuidV7(),
  type: "test.delivery",
  schemaVersion: 1,
  payloadJson: { message: "test" },
  status: "received",
  reason: null,
  receivedAt: now,
  processedAt: null,
});

const seedProject = async () => {
  const id = createUuidV7();
  await getDb().insert(projects).values({
    id,
    name: "Shared inbox lifecycle",
    slug: `inbound-${id}`,
    gitUrl: "https://github.com/example/test.git",
    createdByUserId: createUuidV7(),
    orgId: createUuidV7(),
  });
  return id;
};

const adapter = (
  source: string,
  overrides: Partial<InboundEventAdapter<StoredInboundEvent>> = {},
): InboundEventAdapter<StoredInboundEvent> => ({
  source,
  read: (row) => ({ success: true, value: row }),
  process: () => Promise.resolve({ status: "processed", reason: null }),
  ...overrides,
});

const process = (
  row: StoredInboundEvent,
  provider: InboundEventAdapter<StoredInboundEvent>,
) => processInboundEvent(row.id, {
  inboundEventRepo: repo,
  adapter: provider,
  transaction: (run) => getDb().transaction(async (tx) => {
    await tx.execute(sql`set local statement_timeout = '2s'`);
    return run(tx);
  }),
  timeProvider,
});

const stored = async (id: UuidV7) => {
  const [row] = await getDb().select().from(inboundEvents).where(eq(inboundEvents.id, id));
  return row;
};

const dispatches = (id: UuidV7) =>
  getDb().select().from(inboundEventDispatches).where(eq(inboundEventDispatches.inboundEventId, id));

const failureOf = async <T>(promise: Promise<T>) => {
  try {
    await promise;
    return null;
  } catch (error) {
    return error;
  }
};

describe("shared inbound event lifecycle", () => {
  test("deduplicates by source and external id, not by external id alone", async () => {
    const first = event();
    expect(await repo.insertIfNew(first)).toBe(true);
    expect(await repo.insertIfNew({ ...first, id: createUuidV7() })).toBe(false);
    const second = { ...first, id: createUuidV7(), source: `${first.source}-other` };
    expect(await repo.insertIfNew(second)).toBe(true);
    expect(await process(first, adapter(first.source))).toBe("processed");
    expect(await process(second, adapter(second.source))).toBe("processed");
    expect(await dispatches(first.id)).toEqual([]);
  });

  test("source guard and skip locked prevent another processor from claiming a row", async () => {
    const row = event();
    await repo.insertIfNew(row);
    expect(await process(row, adapter(`${row.source}-wrong`))).toBe("skipped");
    await getDb().transaction(async (tx) => {
      expect(await repo.claimReceived(row.id, tx)).not.toBeNull();
      expect(await process(row, adapter(row.source))).toBe("skipped");
    });
    expect(await process(row, adapter(row.source))).toBe("processed");
    expect(await process(row, adapter(row.source))).toBe("skipped");
  });

  test("writes one real project/rule dispatch and notifies only after commit", async () => {
    const row = event();
    const projectId = await seedProject();
    await repo.insertIfNew(row);
    let decisions = 0;
    let notified = false;
    const key = { projectId, automationId: null, ruleKey: "automation/answer" };
    const provider = adapter(row.source, {
      process: async (_event, context) => {
        const decide = () => {
          decisions += 1;
          return Promise.resolve({
            outcome: "skipped" as const,
            reason: "skipped",
            taskId: null,
            pipelineRunId: null,
          });
        };
        const first = await context.dispatch(key, decide);
        expect(await context.dispatch(key, decide)).toEqual(first);
        return {
          status: "processed",
          reason: null,
          payload: { schemaVersion: 2, payloadJson: { message: "enriched" } },
        };
      },
      afterCommit: async () => {
        expect(await stored(row.id)).toMatchObject({ status: "processed", schemaVersion: 2 });
        expect(await dispatches(row.id)).toHaveLength(1);
        notified = true;
      },
    });
    expect(await process(row, provider)).toBe("processed");
    expect(decisions).toBe(1);
    expect(notified).toBe(true);
    expect(await dispatches(row.id)).toMatchObject([key]);
  });

  test("resumes an existing project decision without repeating its effects", async () => {
    const row = event();
    const projectId = await seedProject();
    const key = { projectId, automationId: null, ruleKey: "automation/resumed" };
    await repo.insertIfNew(row);
    await getDb().transaction(async (tx) => {
      await repo.claimReceived(row.id, tx);
      await repo.appendDispatch(row.id, {
        ...key,
        outcome: "held",
        reason: "run_held",
        taskId: null,
        pipelineRunId: null,
      }, now, tx);
    });
    expect(await process(row, adapter(row.source, {
      process: async (_event, context) => {
        const prior = await context.dispatch(key, () => {
          throw new Error("must not repeat effects");
        });
        expect(prior.outcome).toBe("held");
        return { status: "processed", reason: null };
      },
    }))).toBe("processed");
    expect(await dispatches(row.id)).toHaveLength(1);
  });

  test("commits earlier project work despite a later error and replays only unfinished rules", async () => {
    const row = event();
    const projectId = await seedProject();
    const otherProjectId = await seedProject();
    const firstKey = { projectId, automationId: null, ruleKey: "answer" };
    const laterKey = { projectId: otherProjectId, automationId: null, ruleKey: "later" };
    await repo.insertIfNew(row);
    let notified = false;
    let firstDecisions = 0;
    let laterDecisions = 0;
    expect(await failureOf(process(row, adapter(row.source, {
      process: async (_event, context) => {
        await context.dispatch(firstKey, async (tx) => {
          firstDecisions += 1;
          await tx.update(projects).set({ name: "committed work" }).where(eq(projects.id, projectId));
          return {
            outcome: "started",
            reason: null,
            taskId: null,
            pipelineRunId: null,
          };
        });
        expect(await dispatches(row.id)).toMatchObject([firstKey]);
        await context.dispatch(laterKey, async (tx) => {
          laterDecisions += 1;
          await tx.update(projects).set({ name: "must roll back" }).where(eq(projects.id, otherProjectId));
          throw new Error("rollback");
        });
        return { status: "processed", reason: null };
      },
      afterCommit: () => {
        notified = true;
        return Promise.resolve();
      },
    })))).toMatchObject({ message: "rollback" });
    expect(await stored(row.id)).toMatchObject({ status: "received", processedAt: null });
    expect(await dispatches(row.id)).toMatchObject([firstKey]);
    const [firstProject] = await getDb().select().from(projects).where(eq(projects.id, projectId));
    const [laterProject] = await getDb().select().from(projects).where(eq(projects.id, otherProjectId));
    expect(firstProject?.name).toBe("committed work");
    expect(laterProject?.name).toBe("Shared inbox lifecycle");
    expect(notified).toBe(false);
    expect(await process(row, adapter(row.source, {
      process: async (_event, context) => {
        await context.dispatch(firstKey, () => {
          firstDecisions += 1;
          throw new Error("must not repeat successful work");
        });
        await context.dispatch(laterKey, async (tx) => {
          laterDecisions += 1;
          await tx.update(projects).set({ name: "retried work" }).where(eq(projects.id, otherProjectId));
          return { outcome: "started", reason: null, taskId: null, pipelineRunId: null };
        });
        return { status: "processed", reason: null };
      },
    }))).toBe("processed");
    expect(firstDecisions).toBe(1);
    expect(laterDecisions).toBe(2);
    expect(await dispatches(row.id)).toHaveLength(2);
    expect(await process(row, adapter(row.source))).toBe("skipped");
  });

  test("isolates failed rule work in an independent transaction so the adapter can continue", async () => {
    const row = event();
    const projectId = await seedProject();
    await repo.insertIfNew(row);
    expect(await process(row, adapter(row.source, {
      process: async (_event, context) => {
        expect(await failureOf(context.dispatch(
          { projectId, automationId: null, ruleKey: "bad" },
          async (tx) => {
            await tx.update(projects).set({ name: "must roll back" }).where(eq(projects.id, projectId));
            throw new Error("project failed");
          },
        ))).toMatchObject({ message: "project failed" });
        await context.dispatch(
          { projectId, automationId: null, ruleKey: "good" },
          () => Promise.resolve({
            outcome: "skipped",
            reason: "no_route",
            taskId: null,
            pipelineRunId: null,
          }),
        );
        return { status: "processed", reason: null };
      },
    }))).toBe("processed");
    expect(await dispatches(row.id)).toMatchObject([{ ruleKey: "good" }]);
    const [project] = await getDb().select().from(projects).where(eq(projects.id, projectId));
    expect(project?.name).toBe("Shared inbox lifecycle");
  });

  test("adapter crashes preserve terminal failed decisions as well as successful fanout", async () => {
    const row = event();
    const projectId = await seedProject();
    await repo.insertIfNew(row);
    const keys = ["terminal-failure", "success"].map((ruleKey) => ({
      projectId, automationId: null, ruleKey,
    }));
    expect(await failureOf(process(row, adapter(row.source, {
      process: async (_event, context) => {
        for (const key of keys) {
          await context.dispatch(key, () => Promise.resolve({
            outcome: key.ruleKey === "terminal-failure" ? "failed" : "started",
            reason: key.ruleKey === "terminal-failure" ? "permanent_rejection" : null,
            taskId: null,
            pipelineRunId: null,
          }));
        }
        throw new Error("adapter crashed after fanout");
      },
    })))).toMatchObject({ message: "adapter crashed after fanout" });
    expect(await stored(row.id)).toMatchObject({ status: "received" });
    expect(await dispatches(row.id)).toHaveLength(2);
    expect(await process(row, adapter(row.source, {
      process: async (_event, context) => {
        for (const key of keys) {
          await context.dispatch(key, () => {
            throw new Error("terminal decisions must not repeat");
          });
        }
        return { status: "processed", reason: null };
      },
    }))).toBe("processed");
    expect(await dispatches(row.id)).toHaveLength(2);
  });

  test("holds an exclusive processor claim while independent dispatch FK checks commit", async () => {
    const row = event();
    const projectId = await seedProject();
    await repo.insertIfNew(row);
    const committed = Promise.withResolvers<undefined>();
    const release = Promise.withResolvers<undefined>();
    const first = process(row, adapter(row.source, {
      process: async (_event, context) => {
        try {
          await context.dispatch(
            { projectId, automationId: null, ruleKey: "answer" },
            () => Promise.resolve({
              outcome: "started",
              reason: null,
              taskId: null,
              pipelineRunId: null,
            }),
          );
          committed.resolve(undefined);
          await release.promise;
          return { status: "processed", reason: null };
        } catch (error) {
          committed.reject(error);
          throw error;
        }
      },
    }));
    const firstResult = failureOf(first);
    try {
      await committed.promise;
      expect(await stored(row.id)).toMatchObject({ status: "received" });
      expect(await dispatches(row.id)).toHaveLength(1);
      expect(await process(row, adapter(row.source, {
        process: () => { throw new Error("competing processor must not run"); },
      }))).toBe("skipped");
    } finally {
      release.resolve(undefined);
      expect(await firstResult).toBeNull();
    }
    expect(await stored(row.id)).toMatchObject({ status: "processed" });
  });

  test("unreadable payload fails without invoking provider decisions or creating dispatches", async () => {
    const row = event();
    await repo.insertIfNew(row);
    expect(await process(row, adapter(row.source, {
      read: () => ({ success: false, reason: "unknown version" }),
      process: () => { throw new Error("must not decide"); },
      afterCommit: () => { throw new Error("must not notify"); },
    }))).toBe("failed");
    expect(await stored(row.id)).toMatchObject({
      status: "failed", reason: "unreadable", processedAt: now,
    });
    expect(await dispatches(row.id)).toEqual([]);
  });

  test("notification failure never retries committed effects", async () => {
    const row = event();
    await repo.insertIfNew(row);
    expect(await failureOf(process(row, adapter(row.source, {
      afterCommit: () => { throw new Error("notification failed"); },
    })))).toMatchObject({ message: "notification failed" });
    expect(await stored(row.id)).toMatchObject({ status: "processed" });
    expect(await process(row, adapter(row.source))).toBe("skipped");
  });

  test("stale listing and bounded pruning can be source scoped or shared", async () => {
    const first = event();
    const second = { ...event(`${first.source}-other`), receivedAt: new Date(now.getTime() + 1) };
    await repo.insertIfNew(first);
    await repo.insertIfNew(second);
    const before = new Date(now.getTime() + 2);
    expect(await repo.listStaleReceivedIds(before, 10, undefined, first.source)).toEqual([first.id]);
    expect(await repo.listStaleReceivedIds(before, 0)).toEqual([]);
    expect(await repo.deleteReceivedBefore(before, 0)).toBe(0);
    expect(await repo.deleteReceivedBefore(before, 1, undefined, first.source)).toBe(1);
    expect(await stored(second.id)).toMatchObject({ status: "received" });
    expect(await repo.deleteReceivedBefore(before, 1, undefined, second.source)).toBe(1);
  });
});

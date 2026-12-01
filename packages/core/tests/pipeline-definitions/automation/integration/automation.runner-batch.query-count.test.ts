import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import pg from "pg";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { createAppContext } from "@/lib/di";
import { runWithSqlClient } from "@/lib/db";
import { fixedTimeProvider, unwrapAsync } from "tests/utils";
import {
  CODE_STEP_NOW as NOW,
  importItem as item,
  keyPrefix as prefix,
  projectGrant,
  startClaimedScheduledRun,
} from "tests/tasks/task-run/integration/task-run-code-step-test-support";
import {
  createRunnerHarness,
  projectAutomation,
  uniqueKey,
  type RunnerHarness,
} from "./automation-runner-test-support";

const TRANSACTION_CONTROL = /^\s*(begin|commit|rollback|savepoint|release)\b/i;
const WRITE = /^\s*(insert|update|delete)\b/i;

/**
 * A pool that records the text of every statement its clients run, so a
 * test can count what one request sends to Postgres.
 */
const countingPool = () => {
  const statements: string[] = [];
  const pool = new pg.Pool({
    connectionString: process.env["DATABASE_URL"] ?? "",
    max: 2,
  });
  pool.on("connect", (client) => {
    const query = client.query.bind(client) as (...args: unknown[]) => unknown;
    (client as { query: unknown }).query = (...args: unknown[]) => {
      const [first] = args;
      const text =
        typeof first === "string"
          ? first
          : ((first as { text?: string } | undefined)?.text ?? "");
      statements.push(text);
      return query(...args);
    };
  });
  return { pool, statements };
};

const LABELS = ["triage", "other"];

/**
 * What a work item upsert that adds labels costs in reads once a project
 * automation listens to `workItem.label.added`: the deferred events are
 * delivered as one batch, which reads the items, the project's automations
 * and their versions once, however many items and labels the call adds.
 */
describe("automation runner batch query count", () => {
  const appContext = createAppContext({ timeProvider: fixedTimeProvider(NOW) });
  const { pool, statements } = countingPool();
  let h: RunnerHarness | undefined;
  let automationKey = "";

  beforeAll(async () => {
    h = await createRunnerHarness("batch-query-count");
    automationKey = uniqueKey("labels");
    await h.publish(
      projectAutomation(automationKey, [
        {
          key: "work-item-label-added",
          event: "workItem.label.added",
          next: { routes: [{ kind: "skip" }] },
        },
      ]),
    );
    await h.enable(automationKey);
  });

  afterAll(async () => {
    await pool.end();
  });

  const harness = (): RunnerHarness => {
    if (!h) {
      throw new Error("Expected setup to complete");
    }
    return h;
  };

  const upsertLabelled = async (count: number) => {
    const { apiClient, projectId, ownerId } = harness();
    const p = prefix();
    const claim = await startClaimedScheduledRun(appContext, {
      projectId,
      claimedByUserId: ownerId,
      grants: [
        projectGrant("read"),
        projectGrant("create", { labels: LABELS, keyPrefix: p }),
        projectGrant("update", { keyPrefix: p }),
      ],
    });
    const items = Array.from({ length: count }, (_, index) =>
      item(`${p}${String(index)}`, "2026-10-02T00:00:00.000Z", {
        labels: LABELS,
      }),
    );

    statements.length = 0;
    const response = await runWithSqlClient(
      pool,
      async () =>
        await unwrapAsync(
          apiClient.api["task-runs"]({ taskRunId: claim.task.id })[
            "work-item-upserts"
          ].post({ claimToken: claim.claimToken, items }),
        ),
    );
    expect(response.counts.created).toBe(count);

    const queries = statements.filter(
      (text) => !TRANSACTION_CONTROL.test(text),
    );
    const reads = queries.filter((text) => !WRITE.test(text));
    const activity = queries.filter((text) =>
      /^\s*insert into "app"."work_item_activity/i.test(text),
    );
    return {
      reads,
      activity,
      ids: response.items.map((each) => parseUuidV7(each.workItemId)),
    };
  };

  test("reads stay flat as items × labels grow", async () => {
    const one = await upsertLabelled(1);
    const three = await upsertLabelled(3);

    expect(one.activity).toHaveLength(LABELS.length);
    expect(three.activity).toHaveLength(3 * LABELS.length);
    expect(three.reads).toHaveLength(one.reads.length);

    const automationReads = three.reads.filter((text) =>
      text.includes('from "app"."automations"'),
    );
    expect(automationReads).toHaveLength(1);

    for (const id of three.ids) {
      expect(await harness().activityOf(id)).toEqual([
        `Automation ${automationKey} · workItem.label.added · rule 1: skipped`,
        `Automation ${automationKey} · workItem.label.added · rule 1: skipped`,
      ]);
    }
  });
});

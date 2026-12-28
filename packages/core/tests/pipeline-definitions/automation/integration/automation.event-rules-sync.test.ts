import { beforeAll, describe, expect } from "bun:test";
import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { automationEventRules, automations } from "@/lib/db/schema";
import { createAppContext } from "@/lib/di";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  createAutomationFixture,
  projectAutomationDocument,
  publishAutomationRequest,
  type AutomationFixture,
} from "./automation-test-support";

const eventRule = (
  key: string,
  settings: {
    event?: string;
    concurrency?: { max: number; waiting: number; key?: unknown };
    concurrencyGroups?: string[];
  } = {},
) => ({
  key,
  event: "integrations.github.pull_request",
  ...settings,
  next: { routes: [{ kind: "skip" }] },
});

describe("syncing automation event rules", () => {
  let fixture: AutomationFixture;

  beforeAll(async () => {
    fixture = await createAutomationFixture("event-rules");
  });

  const publish = (key: string, rules: readonly object[]) =>
    publishAutomationRequest(
      fixture,
      projectAutomationDocument(key, rules),
      fixture.headers,
    );

  const rowsOf = async (key: string) => {
    const rows = await getDb()
      .select({ rule: automationEventRules })
      .from(automationEventRules)
      .innerJoin(
        automations,
        eq(automations.id, automationEventRules.automationId),
      )
      .where(
        and(
          eq(automations.projectId, fixture.projectId),
          eq(automations.key, key),
        ),
      )
      .orderBy(
        asc(automationEventRules.createdAt),
        asc(automationEventRules.id),
      );
    return rows.map(({ rule }) => rule);
  };

  const defineGroup = (key: string, per: "project" | "workItem" = "project") =>
    unwrapAsync(
      fixture.apiClient.api
        .projects({ projectId: fixture.projectId })
        ["concurrency-groups"]({ key })
        .put({ per, max: 2, waiting: 1 }, { headers: fixture.headers }),
    );

  concurrentTest(
    "inserts only integration rules, applying defaults and named groups",
    async () => {
      const key = `events-${crypto.randomUUID()}`;
      const group = `shared-${crypto.randomUUID()}`;
      await defineGroup(group);
      await unwrapAsync(
        publish(key, [
          eventRule("pull-request"),
          eventRule("check", {
            event: "integrations.github.check_suite",
            concurrency: { max: 2, waiting: 4 },
            concurrencyGroups: [group],
          }),
          {
            key: "work-item",
            event: "workItem.created",
            next: { routes: [{ kind: "skip" }] },
          },
          {
            key: "scheduled",
            event: "schedule",
            cron: "@daily",
            next: { routes: [{ kind: "skip" }] },
          },
        ]),
      );
      const rows = await rowsOf(key);
      expect(
        rows.map((row) => ({
          key: row.key,
          event: row.event,
          max: row.concurrencyMax,
          waiting: row.concurrencyWaiting,
          groups: row.concurrencyGroupKeys,
          removedAt: row.removedAt,
        })),
      ).toEqual([
        {
          key: "pull-request",
          event: "integrations.github.pull_request",
          max: 3,
          waiting: 20,
          groups: [],
          removedAt: null,
        },
        {
          key: "check",
          event: "integrations.github.check_suite",
          max: 2,
          waiting: 4,
          groups: [group],
          removedAt: null,
        },
      ]);
      const [first] = rows;
      if (!first) throw new Error("Expected a persisted event rule");
      const listed =
        await createAppContext().automationEventRuleRepo.listLiveByAutomationId(
          parseUuidV7(first.automationId),
        );
      expect(listed.map((rule) => rule.key)).toEqual(["check", "pull-request"]);
      expect(
        listed.find((rule) => rule.key === "pull-request")?.concurrency,
      ).toEqual({ max: 3, waiting: 20 });
    },
  );

  concurrentTest(
    "updates event and concurrency by key, and identical publishes preserve rows",
    async () => {
      const key = `update-${crypto.randomUUID()}`;
      const group = `shared-${crypto.randomUUID()}`;
      await defineGroup(group);
      await unwrapAsync(publish(key, [eventRule("trigger")]));
      const [before] = await rowsOf(key);
      if (!before) throw new Error("Expected a persisted event rule");
      const rules = [
        eventRule("trigger", {
          event: "integrations.github.check_suite",
          concurrency: { max: 5, waiting: 7 },
          concurrencyGroups: [group],
        }),
      ];
      await unwrapAsync(publish(key, rules));
      const [after] = await rowsOf(key);
      if (!after) throw new Error("Expected a persisted event rule");
      expect(after).toMatchObject({
        id: before.id,
        createdAt: before.createdAt,
        event: "integrations.github.check_suite",
        concurrencyMax: 5,
        concurrencyWaiting: 7,
        concurrencyGroupKeys: [group],
      });
      expect(await unwrapAsync(publish(key, rules))).toMatchObject({
        published: false,
      });
      expect(await rowsOf(key)).toEqual([after]);
      await unwrapAsync(publish(key, [eventRule("trigger")]));
      expect((await rowsOf(key))[0]).toMatchObject({
        id: before.id,
        concurrencyMax: 3,
        concurrencyWaiting: 20,
        concurrencyGroupKeys: [],
      });
    },
  );

  concurrentTest(
    "mirrors the inline limit's key and clears it when removed",
    async () => {
      const key = `keyed-${crypto.randomUUID()}`;
      const concurrencyKey = {
        concat: [
          "event.github.repo.fullName",
          { value: "#" },
          "event.payload.pull_request.node_id",
        ],
      };
      await unwrapAsync(
        publish(key, [
          eventRule("trigger", {
            concurrency: { max: 1, waiting: 2, key: concurrencyKey },
          }),
        ]),
      );
      const [row] = await rowsOf(key);
      if (!row) throw new Error("Expected a persisted event rule");
      expect(row).toMatchObject({
        concurrencyMax: 1,
        concurrencyWaiting: 2,
        concurrencyKeyJson: concurrencyKey,
      });
      const [listed] =
        await createAppContext().automationEventRuleRepo.listLiveByAutomationId(
          parseUuidV7(row.automationId),
        );
      expect(listed).toMatchObject({
        concurrency: { max: 1, waiting: 2 },
        concurrencyKey,
      });
      await unwrapAsync(publish(key, [eventRule("trigger")]));
      expect((await rowsOf(key))[0]?.concurrencyKeyJson).toBeNull();
    },
  );

  concurrentTest(
    "removes absent keys and reintroduced keys get new rows",
    async () => {
      const key = `remove-${crypto.randomUUID()}`;
      await unwrapAsync(publish(key, [eventRule("keep"), eventRule("remove")]));
      const before = await rowsOf(key);
      await unwrapAsync(publish(key, [eventRule("keep")]));
      const removed = (await rowsOf(key)).find((row) => row.key === "remove");
      expect(removed?.removedAt).toEqual(new Date("2026-11-01T09:00:00.000Z"));
      await unwrapAsync(publish(key, [eventRule("keep"), eventRule("remove")]));
      const after = await rowsOf(key);
      expect(after).toHaveLength(3);
      expect(after.find((row) => row.key === "keep")?.id).toBe(
        before.find((row) => row.key === "keep")?.id,
      );
      expect(
        after.find((row) => row.key === "remove" && row.removedAt === null)?.id,
      ).not.toBe(removed?.id);
      expect(after.find((row) => row.id === removed?.id)).toEqual(removed);
    },
  );

  concurrentTest(
    "rejects missing, deleted, work-item and excess named groups without publishing",
    async () => {
      const projectGroup = `project-${crypto.randomUUID()}`;
      const workItemGroup = `work-item-${crypto.randomUUID()}`;
      const deletedGroup = `deleted-${crypto.randomUUID()}`;
      await defineGroup(projectGroup);
      await defineGroup(workItemGroup, "workItem");
      await defineGroup(deletedGroup);
      await unwrapAsync(
        fixture.apiClient.api
          .projects({ projectId: fixture.projectId })
          ["concurrency-groups"]({ key: deletedGroup })
          .delete(undefined, { headers: fixture.headers }),
      );
      for (const [groups, code] of [
        [[`missing-${crypto.randomUUID()}`], "CONCURRENCY_GROUP_NOT_FOUND"],
        [[deletedGroup], "CONCURRENCY_GROUP_NOT_FOUND"],
        [[workItemGroup], "CONCURRENCY_GROUP_NEEDS_WORK_ITEM"],
        [[projectGroup, workItemGroup], "CONCURRENCY_GROUP_LIMIT_EXCEEDED"],
      ] as const) {
        const key = `invalid-${crypto.randomUUID()}`;
        const response = await publish(key, [
          eventRule("trigger", { concurrencyGroups: [...groups] }),
        ]);
        expect(response.error?.status).toBe(422);
        expect(response.error?.value).toMatchObject({ code });
        expect(await rowsOf(key)).toEqual([]);
      }
    },
  );
});

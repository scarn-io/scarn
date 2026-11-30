import { beforeAll, describe, expect } from "bun:test";
import { createApp } from "@scarn/api/app";
import { createScarnTreaty } from "tests/treaty";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import { createAppContext } from "@/lib/di";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { WorkItemEntity } from "@/work-items/work-item/domain/work-item-entity";

const NOW = new Date("2026-07-01T12:00:00.000Z");

/**
 * The lean reads and writes behind the task-run import:
 * `loadSourceIdentitiesByPlatformIdentities`,
 * `saveManyIfSourceNewerReturningSummaries`, and the batched `setStateMany`.
 */
describe("DrizzleWorkItemRepo source states", () => {
  const appContext = createAppContext({
    timeProvider: fixedTimeProvider(NOW),
  });
  const apiClient = createScarnTreaty(createApp(appContext));
  const repo = appContext.workItemRepo;
  let projectId: UuidV7 | undefined;

  beforeAll(async () => {
    const owner = await createTestUserAndSession({
      email: `work-item-source-states-${crypto.randomUUID()}@example.com`,
    });
    const project = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: "Work Item Source States Project",
          description: "Project for the lean work-item reads",
          gitUrl: "https://github.com/example/test-project.git",
        },
        { headers: { ...owner.authHeaders } },
      ),
    );
    projectId = parseUuidV7(project.id);
  });

  const requireProject = () => {
    if (!projectId) throw new Error("Expected project setup to complete");
    return projectId;
  };

  const jiraItem = (
    platformKey: string,
    sourceUpdatedAt: string,
    extra: { labels?: string[]; state?: "open" | "closed" } = {},
  ) =>
    WorkItemEntity.create({
      projectId: requireProject(),
      platform: "jira",
      platformKey,
      title: `Ticket ${platformKey}`,
      description: "A long description the lean read leaves out.",
      sourceUpdatedAt: new Date(sourceUpdatedAt),
      fields: { priority: "high" },
      labels: extra.labels ?? [],
      state: extra.state ?? "open",
    });

  const identity = (platformKey: string) => ({
    projectId: requireProject(),
    platform: "jira" as const,
    sourceIdentity: platformKey,
  });

  concurrentTest(
    "reads identity, state, labels, parent and sourceUpdatedAt of stored items only",
    async () => {
      const key = `SRC-${crypto.randomUUID()}`;
      const [parent] = await repo.saveMany([
        jiraItem(`${key}-parent`, "2026-06-01T00:00:00.000Z"),
      ]);
      if (!parent) throw new Error("Expected the parent to be saved");
      const [child] = await repo.saveMany([
        jiraItem(key, "2026-06-02T00:00:00.000Z", {
          labels: ["bug"],
          state: "closed",
        }),
      ]);
      if (!child) throw new Error("Expected the child to be saved");
      await repo.save(child.setParent(parent.id, NOW));

      const states = await repo.loadSourceIdentitiesByPlatformIdentities([
        identity(key),
        identity(`${key}-missing`),
      ]);

      expect(states).toEqual([
        {
          id: child.id,
          projectId: requireProject(),
          platform: "jira",
          platformKey: key,
          state: "closed",
          labels: ["bug"],
          parentWorkItemId: parent.id,
          sourceUpdatedAt: new Date("2026-06-02T00:00:00.000Z"),
        },
      ]);
      expect(await repo.loadSourceIdentitiesByPlatformIdentities([])).toEqual(
        [],
      );
    },
  );

  concurrentTest(
    "the summary upsert returns only written rows, without the stale ones",
    async () => {
      const key = `SUM-${crypto.randomUUID()}`;
      await repo.saveMany([jiraItem(`${key}-1`, "2026-06-05T00:00:00.000Z")]);

      const created = jiraItem(`${key}-2`, "2026-06-01T00:00:00.000Z", {
        labels: ["new"],
      });

      const saved = await repo.saveManyIfSourceNewerReturningSummaries([
        jiraItem(`${key}-1`, "2026-06-01T00:00:00.000Z", { labels: ["old"] }),
        created,
      ]);

      expect(saved).toEqual([
        {
          id: created.id,
          projectId: requireProject(),
          platform: "jira",
          platformKey: `${key}-2`,
          state: "open",
          labels: ["new"],
        },
      ]);
    },
  );

  concurrentTest(
    "setStateMany closes and reopens many items in one write, skipping ones already there",
    async () => {
      const key = `STATE-${crypto.randomUUID()}`;
      const [a, b, c] = await repo.saveMany([
        jiraItem(`${key}-a`, "2026-06-01T00:00:00.000Z"),
        jiraItem(`${key}-b`, "2026-06-01T00:00:00.000Z"),
        jiraItem(`${key}-c`, "2026-06-01T00:00:00.000Z", { state: "closed" }),
      ]);
      if (!a || !b || !c) throw new Error("Expected the items to be saved");
      const closure = {
        reason: "superseded" as const,
        resolution: "Replaced",
        closedAt: NOW,
        closedByUserId: null,
        closedByTaskId: null,
      };

      const closed = await repo.setStateMany([
        b.close(closure, NOW),
        a.close(closure, NOW),
      ]);
      const raced = await repo.setStateMany([a.close(closure, NOW)]);
      const reopened = await repo.setStateMany([c.reopen(NOW)]);

      expect(closed.map((workItem) => workItem.id)).toEqual([b.id, a.id]);
      expect(closed[0]).toMatchObject({
        state: "closed",
        closure,
        description: "A long description the lean read leaves out.",
        updatedAt: NOW,
      });
      expect(raced).toEqual([]);
      expect(reopened).toHaveLength(1);
      expect(reopened[0]).toMatchObject({
        id: c.id,
        state: "open",
        closure: null,
      });
      expect(await repo.setStateMany([])).toEqual([]);
    },
  );
});

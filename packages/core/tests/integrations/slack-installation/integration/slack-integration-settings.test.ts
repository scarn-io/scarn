/**
 * A Slack integration's settings (Phase 3 of
 * `docs/plans/slack-integration.md`): validated like chat defaults, git
 * read-only by default, the own limit synced to `integration:<id>`, and the
 * environment and group deletes they refuse. No response carries the bot
 * token.
 */
import { afterAll, describe, expect } from "bun:test";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { concurrencyGroups } from "@/lib/db/schema";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { uniqueEnvironmentName } from "tests/pipeline-definitions/environment/integration/environment-test-support";
import {
  createSlackHarness,
  type SlackHarness,
} from "./slack-install-test-support";
import { createInstalledSlackProject } from "./slack-integration-test-support";

const harnesses: SlackHarness[] = [];

afterAll(async () => {
  for (const h of harnesses) {
    expect(h.bodies.join("\n")).not.toContain("xoxb-");
    await h.stop();
  }
});

const setUp = async () => {
  const h = createSlackHarness();
  harnesses.push(h);
  return await createInstalledSlackProject(h);
};

describe("Slack integration settings", () => {
  concurrentTest(
    "a new integration resolves to read-only git even when the project's defaults turn credentials on",
    async () => {
      const { h, owner, projectId, detail } = await setUp();
      await unwrapAsync(
        h.apiClient.api.projects({ projectId })["chat-defaults"].patch(
          {
            chatDefaults: {
              git: { gitCredentials: "auto" },
              instructions: "Project voice.",
            },
          },
          { headers: owner.authHeaders },
        ),
      );

      const { integration, effective } = await detail();

      expect(integration.settings).toEqual({
        git: { baseBranch: null, gitCredentials: "none" },
      });
      expect(effective.git.gitCredentials).toBe("none");
      expect(effective.instructions).toBe("Project voice.");
    },
  );

  concurrentTest(
    "settings refuse a missing environment and a per-workItem group, and store nothing",
    async () => {
      const { owner, patchAs, putGroup, detail } = await setUp();
      const key = `slack-${crypto.randomUUID().slice(0, 8)}`;
      await putGroup(key, "workItem");

      const missingEnvironment = await patchAs(owner, {
        settings: { environment: { name: uniqueEnvironmentName() } },
      });
      expect(missingEnvironment.error?.status).toBe(422);
      expect(missingEnvironment.error?.value).toMatchObject({
        code: "CHAT_CONFIG_ENVIRONMENT_NOT_FOUND",
      });

      const perWorkItem = await patchAs(owner, {
        settings: { concurrency: { limit: null, group: key } },
      });
      expect(perWorkItem.error?.status).toBe(422);
      expect(perWorkItem.error?.value).toMatchObject({
        code: "CONCURRENCY_GROUP_NEEDS_WORK_ITEM",
      });

      expect((await detail()).integration.settings).toEqual({
        git: { baseBranch: null, gitCredentials: "none" },
      });
    },
  );

  concurrentTest(
    "an own concurrency limit is synced to the integration's chat group",
    async () => {
      const { owner, projectId, integrationId, patchAs } = await setUp();
      const groupRow = async () =>
        (
          await getDb()
            .select()
            .from(concurrencyGroups)
            .where(
              and(
                eq(concurrencyGroups.projectId, projectId),
                eq(concurrencyGroups.kind, "chat"),
                eq(concurrencyGroups.name, `integration:${integrationId}`),
              ),
            )
        )[0];

      const saved = await unwrapAsync(
        patchAs(owner, {
          settings: {
            git: { baseBranch: null, gitCredentials: "none" },
            concurrency: { limit: { max: 2, waiting: 3 }, group: null },
          },
        }),
      );
      expect(saved.integration.settings.concurrency).toEqual({
        limit: { max: 2, waiting: 3 },
        group: null,
      });
      expect(saved.effective.concurrency?.limit).toEqual({
        max: 2,
        waiting: 3,
      });
      expect(await groupRow()).toMatchObject({
        max: 2,
        waiting: 3,
        deletedAt: null,
      });

      await unwrapAsync(patchAs(owner, { settings: {} }));
      expect((await groupRow())?.deletedAt).not.toBeNull();
    },
  );

  concurrentTest(
    "deleting an environment or a named group the settings name is 409",
    async () => {
      const {
        h,
        owner,
        projectId,
        integrationId,
        patchAs,
        publishEnvironment,
        putGroup,
      } = await setUp();
      const name = uniqueEnvironmentName();
      const key = `slack-${crypto.randomUUID().slice(0, 8)}`;
      await publishEnvironment(name);
      await putGroup(key, "project");
      await unwrapAsync(
        patchAs(owner, {
          settings: {
            environment: { name },
            concurrency: { limit: null, group: key },
          },
        }),
      );
      const project = h.apiClient.api.projects({ projectId });
      const source = `integration:${integrationId}`;

      const environment = await project
        .environments({ name })
        .delete(undefined, { headers: owner.authHeaders });
      expect(environment.error?.status).toBe(409);
      expect(environment.error?.value).toMatchObject({
        code: "ENVIRONMENT_IN_USE",
        meta: { name, stepKeys: [], chatConfigs: [source] },
      });
      expect((environment.error?.value as { detail: string }).detail).toContain(
        `Slack integration ${integrationId}`,
      );

      const group = await project["concurrency-groups"]({ key }).delete(
        undefined,
        { headers: owner.authHeaders },
      );
      expect(group.error?.status).toBe(409);
      expect(group.error?.value).toMatchObject({
        code: "CONCURRENCY_GROUP_IN_USE",
        meta: { name: key, chatConfigs: [source] },
      });

      await unwrapAsync(patchAs(owner, { settings: {} }));
      expect(
        await unwrapAsync(
          project
            .environments({ name })
            .delete(undefined, { headers: owner.authHeaders }),
        ),
      ).toEqual({ deleted: true });
    },
  );
});

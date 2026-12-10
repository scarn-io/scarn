/**
 * DB-backed coverage for Phase 7 of `docs/plans/explicit-chats.md`: the
 * project's chat defaults through `GET` / `PATCH
 * /projects/:projectId/chat-defaults` (`settings:write` to change them),
 * per-chat overrides when starting a chat, and the deletes the defaults
 * refuse.
 */
import { afterEach, describe, expect } from "bun:test";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import type { UpdateProjectChatDefaultsBody } from "@/conversations/chat-config/contracts/chat-defaults-contracts";
import { BUILT_IN_CHAT_CONFIG } from "@/conversations/chat-config/domain/chat-config";
import { serialTest, unwrapAsync } from "tests/utils";
import {
  environmentContent,
  uniqueEnvironmentName,
} from "tests/pipeline-definitions/environment/integration/environment-test-support";
import { createRepoConversationHarness } from "./repo-conversation-test-support";

describe("repo conversations: project chat defaults", () => {
  const { h, member, headersFor, created } = createRepoConversationHarness();

  const chatDefaults = () =>
    h.apiClient.api.projects({ projectId: h.requireSetup().projectId })[
      "chat-defaults"
    ];

  const patchAs = async (
    body: UpdateProjectChatDefaultsBody,
    actorId?: UuidV7,
  ) => await chatDefaults().patch(body, headersFor(actorId));

  const publish = async (name: string) => {
    const { projectId, headers } = h.requireSetup();
    await unwrapAsync(
      h.apiClient.api
        .projects({ projectId })
        .environments({ name })
        .put({ content: environmentContent() }, { headers }),
    );
  };

  const putNamedGroup = async (key: string, per: "workItem" | "project") => {
    const { projectId, headers } = h.requireSetup();
    await unwrapAsync(
      h.apiClient.api
        .projects({ projectId })
        ["concurrency-groups"]({ key })
        .put({ per, max: 1, waiting: 0 }, { headers }),
    );
  };

  const chatConfigOf = async (taskId: string) =>
    (await h.loadTask(parseUuidV7(taskId)))?.chatConfigJson;

  afterEach(async () => {
    await unwrapAsync(patchAs({ chatDefaults: null }));
  });

  serialTest(
    "an admin saves the defaults and gets them back with the effective config",
    async () => {
      const saved = await unwrapAsync(
        patchAs({
          chatDefaults: { instructions: "Be brief.", timeoutSeconds: 600 },
        }),
      );
      const expected = {
        chatDefaults: { instructions: "Be brief.", timeoutSeconds: 600 },
        effective: {
          ...BUILT_IN_CHAT_CONFIG,
          instructions: "Be brief.",
          timeoutSeconds: 600,
        },
        inheritedBy: [{ kind: "web" as const }],
      };
      expect(saved).toEqual(expected);
      expect(await unwrapAsync(chatDefaults().get(headersFor()))).toEqual(
        expected,
      );
    },
  );

  serialTest(
    "with no defaults, GET returns null and the built-in config",
    async () => {
      expect(await unwrapAsync(chatDefaults().get(headersFor()))).toEqual({
        chatDefaults: null,
        effective: BUILT_IN_CHAT_CONFIG,
        inheritedBy: [{ kind: "web" }],
      });
    },
  );

  serialTest(
    "saving needs settings:write: write and read members get 403, and read members may read",
    async () => {
      const writer = await member("write");
      const reader = await member("read");
      const body = { chatDefaults: { instructions: "Nope." } };

      expect((await patchAs(body, writer)).error?.status).toBe(403);
      expect((await patchAs(body, reader)).error?.status).toBe(403);
      expect(
        (await unwrapAsync(chatDefaults().get(headersFor(reader))))
          .chatDefaults,
      ).toBeNull();
    },
  );

  serialTest(
    "invalid defaults are refused with 422 and store nothing",
    async () => {
      const key = `chat-${crypto.randomUUID().slice(0, 8)}`;
      await putNamedGroup(key, "workItem");

      const perWorkItem = await patchAs({
        chatDefaults: { concurrency: { limit: null, group: key } },
      });
      expect(perWorkItem.error?.status).toBe(422);
      expect(perWorkItem.error?.value).toMatchObject({
        code: "CONCURRENCY_GROUP_NEEDS_WORK_ITEM",
      });

      const unknownEnvironment = await patchAs({
        chatDefaults: { environment: { name: uniqueEnvironmentName() } },
      });
      expect(unknownEnvironment.error?.status).toBe(422);
      expect(unknownEnvironment.error?.value).toMatchObject({
        code: "CHAT_CONFIG_ENVIRONMENT_NOT_FOUND",
      });

      expect(
        (await unwrapAsync(chatDefaults().get(headersFor()))).chatDefaults,
      ).toBeNull();
    },
  );

  serialTest("overrides apply to one chat only", async () => {
    const name = uniqueEnvironmentName();
    await publish(name);
    await unwrapAsync(patchAs({ chatDefaults: { instructions: "Be brief." } }));
    const { projectId, headers } = h.requireSetup();

    const withOverrides = await unwrapAsync(
      h.apiClient.api.projects({ projectId }).conversations.post(
        {
          body: "Push a fix?",
          overrides: {
            environment: { name },
            git: { gitCredentials: "auto" },
          },
        },
        { headers },
      ),
    );
    const plain = await created("Just looking.");

    expect(await chatConfigOf(withOverrides.taskId ?? "")).toEqual({
      ...BUILT_IN_CHAT_CONFIG,
      instructions: "Be brief.",
      environment: { name },
      git: { baseBranch: null, gitCredentials: "auto" },
    });
    expect(await chatConfigOf(plain.taskId)).toEqual({
      ...BUILT_IN_CHAT_CONFIG,
      instructions: "Be brief.",
    });
  });

  serialTest(
    "an override naming an unknown environment is refused with 422",
    async () => {
      const { projectId, headers } = h.requireSetup();
      const refused = await h.apiClient.api
        .projects({ projectId })
        .conversations.post(
          {
            body: "Where?",
            overrides: { environment: { name: uniqueEnvironmentName() } },
          },
          { headers },
        );
      expect(refused.error?.status).toBe(422);
      expect(refused.error?.value).toMatchObject({
        code: "CHAT_CONFIG_ENVIRONMENT_NOT_FOUND",
      });
    },
  );

  serialTest(
    "deleting an environment the defaults name is refused with 409",
    async () => {
      const name = uniqueEnvironmentName();
      await publish(name);
      await unwrapAsync(patchAs({ chatDefaults: { environment: { name } } }));
      const { projectId, headers } = h.requireSetup();
      const environment = h.apiClient.api
        .projects({ projectId })
        .environments({ name });

      const refused = await environment.delete(undefined, { headers });

      expect(refused.error?.status).toBe(409);
      expect(refused.error?.value).toMatchObject({
        code: "ENVIRONMENT_IN_USE",
        meta: { name, stepKeys: [], chatConfigs: ["project"] },
      });

      await unwrapAsync(patchAs({ chatDefaults: null }));
      expect(
        await unwrapAsync(environment.delete(undefined, { headers })),
      ).toEqual({ deleted: true });
    },
  );

  serialTest(
    "deleting a group the defaults name is refused with 409",
    async () => {
      const key = `chat-${crypto.randomUUID().slice(0, 8)}`;
      await putNamedGroup(key, "project");
      await unwrapAsync(
        patchAs({ chatDefaults: { concurrency: { limit: null, group: key } } }),
      );
      const { projectId, headers } = h.requireSetup();

      const refused = await h.apiClient.api
        .projects({ projectId })
        ["concurrency-groups"]({ key })
        .delete(undefined, { headers });

      expect(refused.error?.status).toBe(409);
      expect(refused.error?.value).toMatchObject({
        code: "CONCURRENCY_GROUP_IN_USE",
        meta: { name: key, chatConfigs: ["project"] },
      });
    },
  );
});

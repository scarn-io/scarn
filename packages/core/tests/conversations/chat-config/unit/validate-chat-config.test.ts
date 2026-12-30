import { describe, expect } from "bun:test";
import {
  validateChatConfig,
  type ValidateChatConfigDeps,
} from "@/conversations/chat-config/application/validate-chat-config";
import type { ChatConfigLayer } from "@/conversations/chat-config/contracts/chat-config";
import type { StoredEnvironmentContent } from "@/pipeline-definitions/environment/contracts/environment-content-stored";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import type { EnvironmentWithLatestVersion } from "@/pipeline-definitions/environment/application/environment-repo";
import {
  ConcurrencyGroupEntity,
  type ConcurrencyGroupPer,
} from "@/pipeline-definitions/concurrency-group/domain/concurrency-group-entity";
import { concurrentTest } from "tests/utils";

const projectId = createUuidV7();
const now = new Date("2026-12-01T00:00:00.000Z");

const backendVars: StoredEnvironmentContent["vars"] = [
  {
    name: "TRAIN",
    source: "value",
    value: "42",
    secret: false,
    applies: "agent",
  },
  { name: "TOKEN", source: "secret", secretName: "TOKEN", applies: "agent" },
];

const fakeDeps = (
  options: {
    environments?: Record<string, StoredEnvironmentContent>;
    groups?: { name: string; per: ConcurrencyGroupPer; deleted?: boolean }[];
  } = {},
): ValidateChatConfigDeps => ({
  environmentRepo: {
    findLiveWithLatestVersionByName: (_projectId, name) => {
      const content = options.environments?.[name];
      return Promise.resolve(
        content === undefined
          ? null
          : ({
              latestVersion: { content },
            } as unknown as EnvironmentWithLatestVersion),
      );
    },
  },
  concurrencyGroupRepo: {
    findByName: ({ name }) => {
      const found = options.groups?.find((group) => group.name === name);
      if (found === undefined) return Promise.resolve(null);
      const group = ConcurrencyGroupEntity.create({
        projectId,
        kind: "named",
        name,
        per: found.per,
        limit: { max: 1, waiting: 0 },
        now,
      });
      return Promise.resolve(
        found.deleted === true
          ? ConcurrencyGroupEntity.rehydrate({
              ...group.toJSON(),
              deletedAt: now,
            })
          : group,
      );
    },
  },
});

const deps = fakeDeps({
  environments: { backend: { vars: backendVars } },
  groups: [
    { name: "worker-capacity", per: "project" },
    { name: "per-item", per: "workItem" },
    { name: "gone", per: "project", deleted: true },
  ],
});

const validate = (
  config: ChatConfigLayer,
  inherited?: ChatConfigLayer | null,
) => validateChatConfig({ projectId, config, inherited }, deps);

const refusal = async (validating: Promise<void>): Promise<unknown> => {
  try {
    await validating;
  } catch (error: unknown) {
    return error;
  }
  throw new Error("expected the config to be refused");
};

describe("validateChatConfig", () => {
  concurrentTest("accepts an empty layer", async () => {
    await validate({});
  });

  concurrentTest("accepts a full valid config", async () => {
    await validate({
      instructions: "Be brief",
      environment: { name: "backend" },
      git: { baseBranch: "release/{{env.TRAIN}}", gitCredentials: "auto" },
      concurrency: { limit: { max: 2, waiting: 0 }, group: "worker-capacity" },
      timeoutSeconds: 60,
      features: {
        workItems: [{ resource: "workItem", action: "read", scope: "project" }],
      },
    });
  });

  concurrentTest(
    "refuses an environment the project doesn't have",
    async () => {
      expect(
        await refusal(validate({ environment: { name: "missing" } })),
      ).toMatchObject({
        code: "CHAT_CONFIG_ENVIRONMENT_NOT_FOUND",
        status: 422,
      });
    },
  );

  concurrentTest(
    "refuses a base branch var the environment doesn't declare",
    async () => {
      expect(
        await refusal(
          validate({
            environment: { name: "backend" },
            git: { baseBranch: "{{env.NOPE}}" },
          }),
        ),
      ).toMatchObject({
        code: "CHAT_CONFIG_BASE_BRANCH_INVALID",
        meta: { token: "env.NOPE", reason: "undeclared" },
      });
    },
  );

  concurrentTest("refuses a base branch naming a secret var", async () => {
    expect(
      await refusal(
        validate({
          environment: { name: "backend" },
          git: { baseBranch: "{{env.TOKEN}}" },
        }),
      ),
    ).toMatchObject({
      code: "CHAT_CONFIG_BASE_BRANCH_INVALID",
      meta: { reason: "secret" },
    });
  });

  concurrentTest(
    "refuses an env base branch on the repo's default environment",
    async () => {
      expect(
        await refusal(validate({ git: { baseBranch: "{{env.TRAIN}}" } })),
      ).toMatchObject({ code: "CHAT_CONFIG_BASE_BRANCH_INVALID" });
    },
  );

  concurrentTest(
    "checks a base branch against the inherited environment",
    async () => {
      await validate(
        { git: { baseBranch: "{{env.TRAIN}}" } },
        { environment: { name: "backend" } },
      );
    },
  );

  concurrentTest(
    "checks an inherited base branch against a new environment",
    async () => {
      expect(
        await refusal(
          validate(
            { environment: null },
            {
              environment: { name: "backend" },
              git: { baseBranch: "{{env.TRAIN}}" },
            },
          ),
        ),
      ).toMatchObject({ code: "CHAT_CONFIG_BASE_BRANCH_INVALID" });
    },
  );

  concurrentTest(
    "leaves an inherited pair it doesn't change alone",
    async () => {
      await validate(
        { timeoutSeconds: 30 },
        { environment: { name: "missing" }, git: { baseBranch: "{{env.X}}" } },
      );
    },
  );

  concurrentTest.each([
    ["a missing group", "nope"],
    ["a deleted group", "gone"],
  ])("refuses %s", async (_label, group) => {
    expect(
      await refusal(validate({ concurrency: { limit: null, group } })),
    ).toMatchObject({
      code: "CONCURRENCY_GROUP_NOT_FOUND",
      meta: { names: [group] },
    });
  });

  concurrentTest("refuses a per-work-item group", async () => {
    expect(
      await refusal(
        validate({ concurrency: { limit: null, group: "per-item" } }),
      ),
    ).toMatchObject({
      code: "CONCURRENCY_GROUP_NEEDS_WORK_ITEM",
      meta: { name: "per-item" },
    });
  });

  concurrentTest(
    "refuses work item grants beyond the project scope",
    async () => {
      expect(
        await refusal(
          validate({
            features: {
              workItems: [
                { resource: "workItem", action: "read", scope: "project" },
                { resource: "workItem", action: "comment", scope: "self" },
              ],
            },
          }),
        ),
      ).toMatchObject({
        code: "CHAT_CONFIG_GRANT_SCOPE",
        meta: {
          refusals: [
            "A chat may only hold grants on project, not comment on self",
          ],
        },
      });
    },
  );
});

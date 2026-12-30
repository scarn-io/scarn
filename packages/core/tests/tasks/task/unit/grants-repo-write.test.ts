import { describe, expect, test } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  BUILT_IN_CHAT_CONFIG,
  chatStartsWithRepoWrite,
} from "@/conversations/chat-config/domain/chat-config";
import { type ChatConfig } from "@/conversations/chat-config/contracts/chat-config";
import { StepDefinitionEntity } from "@/pipeline-definitions/step-definition/domain/step-definition-entity";
import {
  configWritesRepo,
  stepDefinitionTaskSpec,
  stepWritesRepo,
} from "@/tasks/task/application/start-task-from-step-definition";
import { TaskExecutionConfigEntity } from "@/tasks/task-execution-config/domain/task-execution-config-entity";
import {
  holdsRepoWrite,
  REPO_WRITE_GRANT,
  requestedGrantRefusals,
  taskGrants,
  withRepoWrite,
  workItemScopedGrants,
} from "@/tasks/task/domain/grants";
import { grantKindRefusals, type Grant } from "@/tasks/task/contracts/grants";
import { TaskEntity } from "@/tasks/task/domain/task-entity";
import { followUpOf } from "@/tasks/task/domain/task-follow-up";
import { NOW, tx } from "./on-run-ended-fixtures";

const readSelf: Grant = { resource: "workItem", action: "read", scope: "self" };

const configWithMode = (mode: "readOnly" | "readWrite") =>
  TaskExecutionConfigEntity.create({
    projectId: createUuidV7(),
    content: {
      environment: null,
      git: { mode },
      mcp: null,
      healthChecks: null,
    },
  });

const step = (taskExecutionConfigId: TaskExecutionConfigEntity["id"] | null) =>
  StepDefinitionEntity.create({
    projectId: createUuidV7(),
    key: "fix",
    name: "Fix",
    description: null,
    prompt: "Fix the bug.",
    version: 1,
    kind: "user_defined",
    inputSchemaJson: { type: "object" },
    resultSchemaJson: null,
    taskExecutionConfigId,
    status: "active",
  });

const repoFor = (config: TaskExecutionConfigEntity) => ({
  taskExecutionConfigRepo: {
    load: (id: string) => Promise.resolve(id === config.id ? config : null),
  },
});

const withAuto = (config: ChatConfig): ChatConfig => ({
  ...config,
  git: { ...config.git, gitCredentials: "auto" },
});

describe("the repo grant", () => {
  test.concurrent(
    "withRepoWrite joins it once, or leaves grants as given",
    () => {
      expect(withRepoWrite([readSelf], true)).toEqual([
        readSelf,
        REPO_WRITE_GRANT,
      ]);
      expect(withRepoWrite([readSelf, REPO_WRITE_GRANT], true)).toEqual([
        readSelf,
        REPO_WRITE_GRANT,
      ]);
      expect(withRepoWrite([readSelf], false)).toEqual([readSelf]);
      expect(holdsRepoWrite(withRepoWrite([], true))).toBe(true);
      expect(holdsRepoWrite([readSelf])).toBe(false);
    },
  );

  test.concurrent("is not a work-item grant", () => {
    expect(workItemScopedGrants([readSelf, REPO_WRITE_GRANT])).toEqual([
      readSelf,
    ]);
  });

  test.concurrent("a Task with no work item keeps it", () => {
    expect(
      taskGrants([readSelf, REPO_WRITE_GRANT], { workItemId: null }),
    ).toEqual([REPO_WRITE_GRANT]);
  });

  test.concurrent("a step may not list it", () => {
    expect(grantKindRefusals("user_defined", [REPO_WRITE_GRANT])).toHaveLength(
      1,
    );
    expect(grantKindRefusals("code", [REPO_WRITE_GRANT])).toHaveLength(1);
  });

  test.concurrent("an agent may ask for it at runtime", () => {
    expect(requestedGrantRefusals([REPO_WRITE_GRANT], { chat: false })).toEqual(
      [],
    );
    expect(requestedGrantRefusals([REPO_WRITE_GRANT], { chat: true })).toEqual(
      [],
    );
  });

  test.concurrent("a chat may ask for nothing else", () => {
    expect(requestedGrantRefusals([readSelf], { chat: true })).toEqual([
      "A chat may only ask for write on repo, not read on workItem",
    ]);
    expect(requestedGrantRefusals([readSelf], { chat: false })).toEqual([]);
  });
});

describe("a step Task's repo grant", () => {
  test.concurrent(
    "follows its config's repo mode, readWrite by default",
    () => {
      expect(configWritesRepo(null)).toBe(true);
      expect(configWritesRepo({ git: null })).toBe(true);
      expect(configWritesRepo(configWithMode("readWrite"))).toBe(true);
      expect(configWritesRepo(configWithMode("readOnly"))).toBe(false);
    },
  );

  test.concurrent("a readWrite step's Task holds it", async () => {
    const config = configWithMode("readWrite");
    const stepDefinition = step(config.id);
    const spec = stepDefinitionTaskSpec(
      stepDefinition,
      await stepWritesRepo(stepDefinition, repoFor(config), tx),
    );
    expect(holdsRepoWrite(spec.grants)).toBe(true);
  });

  test.concurrent("a readOnly step's Task does not", async () => {
    const config = configWithMode("readOnly");
    const stepDefinition = step(config.id);
    const spec = stepDefinitionTaskSpec(
      stepDefinition,
      await stepWritesRepo(stepDefinition, repoFor(config), tx),
    );
    expect(holdsRepoWrite(spec.grants)).toBe(false);
  });
});

describe("a chat's repo grant", () => {
  test.concurrent(
    "needs gitCredentials auto and a starter with code:write",
    () => {
      expect(
        chatStartsWithRepoWrite(withAuto(BUILT_IN_CHAT_CONFIG), true),
      ).toBe(true);
      expect(
        chatStartsWithRepoWrite(withAuto(BUILT_IN_CHAT_CONFIG), false),
      ).toBe(false);
      expect(chatStartsWithRepoWrite(BUILT_IN_CHAT_CONFIG, true)).toBe(false);
    },
  );

  test.concurrent("a follow-up keeps it", () => {
    const chat = TaskEntity.create({
      projectId: createUuidV7(),
      workItemId: null,
      conversationId: createUuidV7(),
      chatConfig: withAuto(BUILT_IN_CHAT_CONFIG),
      kind: "agent",
      prompt: "Fix the bug.",
      grants: withRepoWrite([], true),
      startedByUserId: createUuidV7(),
      status: "succeeded",
      createdAt: NOW,
    });
    expect(holdsRepoWrite(chat.grants)).toBe(true);
    expect(
      holdsRepoWrite(followUpOf(chat, { status: "queued", now: NOW }).grants),
    ).toBe(true);
  });
});

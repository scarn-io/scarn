import { describe, expect } from "bun:test";
import {
  BUILT_IN_CHAT_CONFIG,
  chatGrantRefusals,
  resolveChatConfig,
} from "@/conversations/chat-config/domain/chat-config";
import {
  chatConfigInputSchema,
  chatConfigLayerInputSchema,
  type ChatConfig,
  type ChatConfigLayer,
} from "@/conversations/chat-config/contracts/chat-config";
import type { Grant } from "@/tasks/task/contracts/grants";
import { concurrentTest } from "tests/utils";

const readProject: Grant = {
  resource: "workItem",
  action: "read",
  scope: "project",
};

const fullLayer = (label: string): ChatConfig => ({
  instructions: `${label} prompt`,
  environment: { name: `${label}-env` },
  git: { baseBranch: `${label}-branch`, gitCredentials: "auto" },
  concurrency: { limit: { max: 2, waiting: 1 }, group: `${label}-group` },
  timeoutSeconds: label.length * 100,
  features: {
    workItems: [{ resource: "workItem", action: "read", scope: "project" }],
    designer: false,
  },
});

describe("resolveChatConfig", () => {
  concurrentTest("is the built-in config with no layers", () => {
    expect(resolveChatConfig({})).toEqual(BUILT_IN_CHAT_CONFIG);
    expect(BUILT_IN_CHAT_CONFIG).toEqual({
      instructions: null,
      environment: null,
      git: { baseBranch: null, gitCredentials: "none" },
      concurrency: null,
      timeoutSeconds: null,
      features: { workItems: [], designer: false },
    });
  });

  concurrentTest("takes every field from the project's chat defaults", () => {
    expect(resolveChatConfig({ project: fullLayer("project") })).toEqual(
      fullLayer("project"),
    );
  });

  concurrentTest(
    "a surface's override wins over the project, field by field",
    () => {
      const resolved = resolveChatConfig({
        surface: { instructions: "surface prompt", timeoutSeconds: null },
        project: fullLayer("project"),
      });
      expect(resolved).toEqual({
        ...fullLayer("project"),
        instructions: "surface prompt",
        timeoutSeconds: null,
      });
    },
  );

  concurrentTest("an explicit null is set: it doesn't inherit", () => {
    const resolved = resolveChatConfig({
      surface: { environment: null, concurrency: null },
      project: fullLayer("project"),
    });
    expect(resolved.environment).toBeNull();
    expect(resolved.concurrency).toBeNull();
  });

  concurrentTest("the person's choice wins for environment and git", () => {
    const resolved = resolveChatConfig({
      person: {
        environment: { name: "person-env" },
        git: { baseBranch: "person-branch" },
      },
      surface: fullLayer("surface"),
      project: fullLayer("project"),
    });
    expect(resolved).toEqual({
      ...fullLayer("surface"),
      environment: { name: "person-env" },
      git: { baseBranch: "person-branch", gitCredentials: "auto" },
    });
  });

  concurrentTest("ignores anything else a person's choice carries", () => {
    const resolved = resolveChatConfig({
      person: { instructions: "sneaky", timeoutSeconds: 5 } as ChatConfigLayer,
      project: fullLayer("project"),
    });
    expect(resolved.instructions).toBe("project prompt");
    expect(resolved.timeoutSeconds).toBe(fullLayer("project").timeoutSeconds);
  });

  concurrentTest(
    "resolves git's base branch and credentials separately",
    () => {
      const resolved = resolveChatConfig({
        person: { git: { gitCredentials: "none" } },
        surface: { git: { gitCredentials: "auto" } },
        project: { git: { baseBranch: "develop" } },
      });
      expect(resolved.git).toEqual({
        baseBranch: "develop",
        gitCredentials: "none",
      });
    },
  );

  concurrentTest("falls back to built-in per field", () => {
    const resolved = resolveChatConfig({
      surface: { git: { baseBranch: "main" } },
      project: { timeoutSeconds: 60 },
    });
    expect(resolved).toEqual({
      ...BUILT_IN_CHAT_CONFIG,
      git: { baseBranch: "main", gitCredentials: "none" },
      timeoutSeconds: 60,
    });
  });

  concurrentTest("copies what it returns", () => {
    const project = fullLayer("project");
    const resolved = resolveChatConfig({ project });
    resolved.features.workItems.push(readProject);
    if (resolved.environment !== null) resolved.environment.name = "changed";
    expect(project.features.workItems).toHaveLength(1);
    expect(project.environment).toEqual({ name: "project-env" });
    expect(resolveChatConfig({}).features.workItems).toEqual([]);
  });
});

describe("chat config input schemas", () => {
  concurrentTest("accepts a complete config", () => {
    const parsed = chatConfigInputSchema.parse(fullLayer("project"));
    expect(parsed).toEqual(fullLayer("project"));
  });

  concurrentTest("reads empty instructions as the built-in prompt", () => {
    const parsed = chatConfigLayerInputSchema.parse({ instructions: "   " });
    expect(parsed.instructions).toBeNull();
  });

  concurrentTest(
    "accepts a partial layer and keeps absent fields absent",
    () => {
      const parsed = chatConfigLayerInputSchema.parse({
        git: { gitCredentials: "auto" },
      });
      expect(parsed).toEqual({ git: { gitCredentials: "auto" } });
    },
  );

  concurrentTest.each([
    ["an unknown key", { colour: "blue" }],
    [
      "a concurrency with neither limit nor group",
      { concurrency: { limit: null, group: null } },
    ],
    [
      "a limit with max 0",
      { concurrency: { limit: { max: 0, waiting: 0 }, group: null } },
    ],
    ["a bad group key", { concurrency: { limit: null, group: "Not A Key" } }],
    ["a bad environment name", { environment: { name: "Bad Name" } }],
    ["a zero timeout", { timeoutSeconds: 0 }],
    ["a fractional timeout", { timeoutSeconds: 1.5 }],
    ["unknown credentials", { git: { gitCredentials: "always" } }],
    ["an invalid branch name", { git: { baseBranch: "a..b" } }],
    [
      "an {{input}} token in the base branch",
      { git: { baseBranch: "{{input.x}}" } },
    ],
    [
      "duplicate grants",
      { features: { workItems: [readProject, readProject] } },
    ],
  ])("refuses %s", (_label, layer) => {
    expect(chatConfigLayerInputSchema.safeParse(layer).success).toBe(false);
  });

  concurrentTest("accepts an {{env.X}} base branch", () => {
    expect(
      chatConfigLayerInputSchema.safeParse({
        git: { baseBranch: "release/{{env.TRAIN}}" },
      }).success,
    ).toBe(true);
  });
});

describe("chatGrantRefusals", () => {
  concurrentTest("allows project grants", () => {
    expect(
      chatGrantRefusals([
        readProject,
        {
          resource: "workItem",
          action: "create",
          scope: "project",
          labels: ["x"],
        },
      ]),
    ).toEqual([]);
  });

  concurrentTest("refuses self and children grants", () => {
    expect(
      chatGrantRefusals([
        { resource: "workItem", action: "read", scope: "self" },
        { resource: "workItem", action: "comment", scope: "children" },
      ]),
    ).toEqual([
      "A chat may only hold grants on project, not read on self",
      "A chat may only hold grants on project, not comment on children",
    ]);
  });

  concurrentTest("refuses update on project, which only code steps use", () => {
    expect(
      chatGrantRefusals([
        { resource: "workItem", action: "update", scope: "project" },
      ]),
    ).toEqual([
      "A chat may not hold update on project, which only code steps use",
    ]);
  });
});

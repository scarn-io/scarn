import { describe, expect, test } from "bun:test";
import {
  defineCodeStep,
  defineStep,
  toStepSpec,
  z,
} from "@scarn/sdk/steps";
import { playwright } from "@scarn/sdk/connectors";
import { buildLocalStepCatalog } from "../../../../src/pipelines/pipeline-studio/application/compute-studio-snapshot";

describe("buildLocalStepCatalog", () => {
  test("builds contracts from step handles, with their declared errors", () => {
    const plan = defineStep({
      key: "plan",
      name: "Plan",
      agentPrompt: "Plan it.",
      result: z.object({ files: z.array(z.string()) }),
      errors: ["NoPlan"],
    });
    const fix = defineCodeStep({ key: "fix", name: "Fix", fn: () => ({}) });

    const catalog = buildLocalStepCatalog([plan, fix]);

    expect(catalog["plan"]?.errors).toEqual(["NoPlan"]);
    expect(catalog["plan"]?.inputSchema).toBe(true);
    expect(catalog["plan"]?.resultSchema).toMatchObject({ type: "object" });
    expect(catalog["fix"]).toEqual({
      inputSchema: true,
      resultSchema: true,
      errors: [],
      sideEffects: true,
      summary: {
        stepKey: "fix",
        environment: {
          kind: "inline",
          runtime: { kind: "managed", id: "bun1" },
        },
        connectors: [],
      },
    });
  });

  test("carries the tool an MCP tool step calls", () => {
    const catalog = buildLocalStepCatalog([
      {
        key: "create-issue",
        name: "Create issue",
        description: null,
        kind: "mcp_tool",
        status: "active",
        environment: null,
        prompt: null,
        inputSchemaJson: null,
        resultSchemaJson: { type: "object" },
        opencodeMcpJson: null,
        healthChecksJson: null,
        toolCall: {
          server: "linear",
          tool: "create_issue",
          argsTemplate: {},
          toolSchemas: { input: { type: "object" }, output: null },
        },
      },
    ]);

    expect(catalog["create-issue"]?.mcpTool).toEqual({
      server: "linear",
      tool: "create_issue",
    });
    expect(catalog["create-issue"]?.resultSchema).toEqual({ type: "object" });
  });

  test("carries the MCP server keys a code step mounts", () => {
    const fix = toStepSpec(
      defineCodeStep({ key: "fix", name: "Fix", fn: () => ({}) }),
    );
    const catalog = buildLocalStepCatalog([
      {
        ...fix,
        opencodeMcpJson: {
          db: { type: "local", command: ["db-mcp"] },
          docs: { type: "remote", url: "https://docs.example/mcp" },
        },
      },
    ]);

    expect(catalog["fix"]?.mcpServers).toEqual(["db", "docs"]);
  });

  test("summarizes an agent step's named environment without resolving it", () => {
    const plan = toStepSpec(
      defineStep({ key: "plan", name: "Plan", agentPrompt: "Plan it." }),
    );

    const catalog = buildLocalStepCatalog([
      { ...plan, environment: { kind: "named", name: "frontend" } },
    ]);

    expect(catalog["plan"]?.summary).toEqual({
      stepKey: "plan",
      environment: { kind: "named", name: "frontend", runtime: null },
      connectors: [],
    });
  });

  test("summarizes an inline image environment", () => {
    const plan = toStepSpec(
      defineStep({ key: "plan", name: "Plan", agentPrompt: "Plan it." }),
    );
    const runtime = { kind: "image", ref: "ghcr.io/acme/ci:1" } as const;

    const catalog = buildLocalStepCatalog([
      { ...plan, environment: { kind: "inline", runtime, envJson: null } },
    ]);

    expect(catalog["plan"]?.summary?.environment).toEqual({
      kind: "inline",
      runtime,
    });
  });

  test("summarizes a code step's catalog connector", () => {
    const fix = defineCodeStep({
      key: "fix",
      name: "Fix",
      connectors: { playwright },
      fn: () => ({}),
    });

    expect(buildLocalStepCatalog([fix])["fix"]?.summary?.connectors).toEqual([
      { id: "playwright", server: "playwright" },
    ]);
  });

  test("summarizes an MCP tool step as running on the worker", () => {
    const catalog = buildLocalStepCatalog([
      {
        key: "create-issue",
        name: "Create issue",
        description: null,
        kind: "mcp_tool",
        status: "active",
        environment: { kind: "inline", envJson: null },
        prompt: null,
        inputSchemaJson: null,
        resultSchemaJson: null,
        opencodeMcpJson: {
          linear: { type: "remote", url: "https://mcp.linear.app/mcp" },
        },
        healthChecksJson: null,
        toolCall: {
          server: "linear",
          tool: "create_issue",
          argsTemplate: {},
          toolSchemas: { input: { type: "object" }, output: null },
        },
      },
    ]);

    expect(catalog["create-issue"]?.summary).toEqual({
      stepKey: "create-issue",
      environment: { kind: "worker" },
      connectors: [{ id: "linear", server: "linear" }],
    });
  });

  test("keeps the last step of each key", () => {
    const first = defineStep({ key: "s", name: "S", agentPrompt: "p" });
    const last = defineStep({
      key: "s",
      name: "S",
      agentPrompt: "p",
      errors: ["Late"],
    });

    expect(buildLocalStepCatalog([first, last])["s"]?.errors).toEqual(["Late"]);
  });
});

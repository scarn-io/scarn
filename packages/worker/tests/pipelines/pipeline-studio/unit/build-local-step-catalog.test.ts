import { describe, expect, test } from "bun:test";
import {
  codeStep,
  defineStep,
  toStepSpec,
  z,
} from "@scarn/sdk/definitions/steps";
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
    const fix = codeStep({ key: "fix", name: "Fix", fn: () => ({}) });

    const catalog = buildLocalStepCatalog([plan, fix]);

    expect(catalog["plan"]?.errors).toEqual(["NoPlan"]);
    expect(catalog["plan"]?.inputSchema).toBe(true);
    expect(catalog["plan"]?.resultSchema).toMatchObject({ type: "object" });
    expect(catalog["fix"]).toEqual({
      inputSchema: true,
      resultSchema: true,
      errors: [],
      sideEffects: true,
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
      codeStep({ key: "fix", name: "Fix", fn: () => ({}) }),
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

  test("keeps the last step of each key", () => {
    const first = defineStep({ key: "s", name: "S", agentPrompt: "p" });
    const last = defineStep({
      key: "s",
      name: "S",
      agentPrompt: "p",
      errors: ["Late"],
    });

    expect(buildLocalStepCatalog([first, last])["s"]?.errors).toEqual([
      "Late",
    ]);
  });
});

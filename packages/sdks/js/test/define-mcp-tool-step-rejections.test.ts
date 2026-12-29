import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { defaultMcpToolStepKey, Env, toStepSpec } from "../src/steps";
import { defineEnvironment } from "../src/environments/define-environment";
import { validateDefinitionSpecs } from "../src/validation";
import { Mcp } from "../src/connectors";
import { notion, notionToolsConnector } from "./mcp-tool-step-fixtures";
import { authoringError } from "./test-support";

describe("default keys", () => {
  test("kebab-cases the handle and tool names", () => {
    expect(defaultMcpToolStepKey("Notion", "createPages")).toBe(
      "notion-create-pages",
    );
    expect(defaultMcpToolStepKey("my_server", "API.search")).toBe(
      "my-server-api-search",
    );
  });

  test("rejects a default key that is empty after normalising or too long", () => {
    expect(() => defaultMcpToolStepKey("—", "…")).toThrow(/\.step\(\{ key/);
    expect(
      authoringError(() => defaultMcpToolStepKey("server", "x".repeat(80)))
        .code,
    ).toBe("STEP_KEY_TOO_LONG");
  });

  test("an explicit key skips the default", () => {
    const id = "x".repeat(60);
    const long = notionToolsConnector(id, Mcp.ref(id));
    expect(() => long.tools.search.step()).toThrow(/\.step\(\{ key/);
    expect(long.tools.search.step({ key: "short" }).key).toBe("short");
  });
});

describe("define-time rejections", () => {
  test("a connector with health checks", () => {
    const checked = notionToolsConnector("checked", Mcp.ref("checked"), {
      ping: { tool: "ping" },
    });
    expect(authoringError(() => checked.tools.search.step()).code).toBe(
      "STEP_CONNECTOR_CHECKS_UNSUPPORTED",
    );
    expect(() => checked.disableAllChecks().tools.search.step()).not.toThrow();
  });

  test("a secret env token in args", () => {
    expect(
      authoringError(() =>
        notion.tools.createPages.step({
          key: "secret-args",
          inputSchema: z.object({}),
          args: ({ env }) => ({
            parent: {
              page_id: (env as Record<string, string>).NOTION_TOKEN as string,
            },
            pages: [],
          }),
          environment: { vars: { NOTION_TOKEN: Env.secret("NOTION_TOKEN") } },
        }),
      ).code,
    ).toBe("STEP_ARGS_ENV_INVALID");
  });

  test("an undeclared env token in args", () => {
    expect(
      authoringError(() =>
        notion.tools.createPages.step({
          key: "undeclared-args",
          inputSchema: z.object({}),
          args: () => ({
            parent: { page_id: "{{env.MISSING}}" },
            pages: [],
          }),
        }),
      ).code,
    ).toBe("STEP_ARGS_ENV_INVALID");
  });

  test("inputSchema without args", () => {
    expect(
      authoringError(() =>
        // @ts-expect-error inputSchema needs args
        notion.tools.search.step({ inputSchema: z.object({ q: z.string() }) }),
      ).code,
    ).toBe("STEP_INPUT_SCHEMA_NEEDS_ARGS");
  });

  test("args without inputSchema", () => {
    expect(
      authoringError(() =>
        // @ts-expect-error args needs inputSchema
        notion.tools.search.step({ args: () => ({ query: "x" }) }),
      ).code,
    ).toBe("STEP_ARGS_NEED_INPUT_SCHEMA");
  });

  test("args that transform a value", () => {
    expect(() =>
      notion.tools.search.step({
        key: "transform",
        inputSchema: z.object({ q: z.string() }),
        args: ({ input }) => ({ query: input.q.toUpperCase() }),
      }),
    ).toThrow(/defineCodeStep/);
  });

  test("an environment handle's secret var in args", () => {
    const environment = defineEnvironment({
      name: "notion-env",
      vars: { NOTION_SECRET: Env.secret("NOTION_SECRET") },
    });
    expect(
      authoringError(() =>
        notion.tools.createPages.step({
          key: "handle-secret-args",
          inputSchema: z.object({}),
          args: ({ env }) => ({
            parent: {
              page_id: (env as Record<string, string>).NOTION_SECRET as string,
            },
            pages: [],
          }),
          environment,
        }),
      ).code,
    ).toBe("STEP_ARGS_ENV_INVALID");
  });
});

describe("validateDefinitionSpecs on mcp_tool specs", () => {
  test("flags a hand-built spec with a missing tool call or a second server", () => {
    const spec = toStepSpec(notion.tools.search.step());
    const missing = { ...spec, toolCall: undefined };
    const twoServers = {
      ...spec,
      opencodeMcpJson: {
        ...spec.opencodeMcpJson,
        other: { type: "ref" as const },
      },
    };
    const onCode = { ...spec, kind: "code" as const, resultSchemaJson: {} };
    const messages = validateDefinitionSpecs([
      { ...missing, key: "a" },
      { ...twoServers, key: "b" },
      { ...onCode, key: "c" },
    ]).map((issue) => issue.message);
    expect(messages).toEqual([
      'Step "a": an mcp_tool step needs a toolCall.',
      expect.stringContaining(
        'Step "b": an mcp_tool step declares exactly one MCP server',
      ) as string,
      'Step "c": only an mcp_tool step has a toolCall, not code.',
    ]);
  });
});

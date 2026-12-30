import { describe, expect, expectTypeOf, test } from "bun:test";
import { z } from "zod";

import {
  McpUnavailableError,
  defineCodeStep,
  failStep,
  toStepSpec,
  type ConnectorClients,
  type StepDefinitionSpec,
} from "../src/steps";
import { createFakeConnectorClients, createFakeRun } from "../src/testing";
import type { McpToolContentResult } from "../src/pipelines/types";
import { validateDefinitionSpecs } from "../src/validation";
import { defineConnector, Mcp } from "../src/connectors";
import { notion } from "./mcp-tool-step-fixtures";

const postgres = defineConnector({
  id: "postgres",
  label: "Postgres",
  description: "The database.",
  backend: Mcp.ref("postgres"),
  healthChecks: {
    query: { tool: "query", args: { sql: "select 1" } },
    slow: { tool: "slow", enabled: false },
  },
});

describe("defineCodeStep — connectors typing", () => {
  test("context.connectors has a typed method per catalog tool plus call", () => {
    defineCodeStep({
      key: "typed",
      name: "Typed",
      connectors: { docs: notion, db: postgres },
      fn: (_input, context) => {
        expectTypeOf(context.connectors).toEqualTypeOf<
          ConnectorClients<{ docs: typeof notion; db: typeof postgres }>
        >();
        expectTypeOf(context.connectors.docs.search)
          .parameter(0)
          .toEqualTypeOf<{
            query: string;
            limit?: number | undefined;
          }>();
        expectTypeOf(
          context.connectors.docs.search,
        ).returns.resolves.toEqualTypeOf<{
          results: { title: string }[];
        }>();
        expectTypeOf(
          context.connectors.docs.createPages,
        ).returns.resolves.toEqualTypeOf<McpToolContentResult>();
        expectTypeOf(context.connectors.db.call)
          .parameter(0)
          .toEqualTypeOf<string>();
        expectTypeOf(context.artifactsDir).toEqualTypeOf<string>();
        // @ts-expect-error postgres has no catalog, so no typed methods
        void context.connectors.db.query;
        // @ts-expect-error "missing" isn't one of the step's servers
        void context.connectors.missing;
        // @ts-expect-error search requires `query`
        void context.connectors.docs.search({ limit: 1 });
        return {};
      },
    });
  });

  test("a step without connectors has no context.connectors", () => {
    defineCodeStep({
      key: "plain",
      name: "Plain",
      fn: (_input, context) => {
        expectTypeOf(context.artifactsDir).toEqualTypeOf<string>();
        // @ts-expect-error no connectors
        void context.connectors;
        return {};
      },
    });
  });
});

describe("defineCodeStep — connectors compile", () => {
  test("servers and their enabled health checks compile under the step's keys", () => {
    const spec = defineCodeStep({
      key: "sync",
      name: "Sync",
      connectors: { docs: notion, db: postgres },
      fn: () => ({}),
    });

    expect(spec.opencodeMcpJson).toEqual({
      docs: { type: "ref", name: "notion", auth: { connection: "notion" } },
      db: {
        type: "ref",
        name: "postgres",
      },
    });
    expect(spec.healthChecksJson).toEqual([
      {
        kind: "tool",
        mcp: "db",
        name: "db.query",
        tool: "query",
        args: { sql: "select 1" },
        serialGroup: "db",
        severity: "required",
      },
    ]);
    expect(spec.environment).toEqual({
      kind: "inline",
      runtime: { kind: "managed", id: "bun1" },
      envJson: null,
    });
    expect(validateDefinitionSpecs([spec])).toEqual([]);
  });

  test("a step without connectors compiles no servers and keeps fn as its entrypoint", () => {
    const fn = () => ({});
    const spec = defineCodeStep({ key: "plain", name: "Plain", fn });
    expect(spec.opencodeMcpJson).toBeNull();
    expect(spec.healthChecksJson).toBeNull();
    expect(spec.entrypoint?.fn).toBe(fn);
  });

  test("empty connectors compile like no connectors", () => {
    const spec = defineCodeStep({
      key: "plain",
      name: "Plain",
      connectors: {},
      fn: () => 1,
    });
    expect(spec.opencodeMcpJson).toBeNull();
    expect(spec.healthChecksJson).toBeNull();
  });

  test("the entrypoint adds connectors to the worker's context and keeps the rest", async () => {
    let seen: { artifactsDir: string; hasClient: boolean } | undefined;
    const spec = defineCodeStep({
      key: "ctx",
      name: "Ctx",
      connectors: { docs: notion },
      fn: (_input, context) => {
        seen = {
          artifactsDir: context.artifactsDir,
          hasClient: typeof context.connectors.docs.call === "function",
        };
        return { ok: true };
      },
    });
    const result = await spec.entrypoint?.fn(
      {},
      { artifactsDir: "/a", fail: failStep, run: createFakeRun() },
    );
    expect(result).toEqual({ ok: true });
    expect(seen).toEqual({ artifactsDir: "/a", hasClient: true });
  });

  test("outside a run, a call through the entrypoint throws McpUnavailableError", async () => {
    const spec = defineCodeStep({
      key: "find-page",
      name: "Find page",
      connectors: { docs: notion },
      inputSchema: z.object({ title: z.string() }),
      fn: async (input, { connectors }) => {
        const found = await connectors.docs.search({ query: input.title });
        return { count: found.results.length };
      },
    });
    const saved = {
      url: process.env["SCARN_MCP_BRIDGE_URL"],
      token: process.env["SCARN_MCP_BRIDGE_TOKEN"],
    };
    delete process.env["SCARN_MCP_BRIDGE_URL"];
    delete process.env["SCARN_MCP_BRIDGE_TOKEN"];
    try {
      let failure: unknown;
      try {
        await spec.entrypoint?.fn(
          { title: "x" },
          { artifactsDir: "/a", fail: failStep, run: createFakeRun() },
        );
      } catch (error) {
        failure = error;
      }
      expect(failure).toBeInstanceOf(McpUnavailableError);
    } finally {
      if (saved.url !== undefined)
        process.env["SCARN_MCP_BRIDGE_URL"] = saved.url;
      if (saved.token !== undefined)
        process.env["SCARN_MCP_BRIDGE_TOKEN"] = saved.token;
    }
  });

  test("fn stays unit-testable with fake clients passed as context.connectors", async () => {
    const mounted = { docs: notion };
    const findPage = async (
      input: { title: string },
      { connectors }: { connectors: ConnectorClients<typeof mounted> },
    ) => {
      const found = await connectors.docs.search({ query: input.title });
      return { count: found.results.length };
    };
    defineCodeStep({
      key: "find-page",
      name: "Find page",
      connectors: mounted,
      inputSchema: z.object({ title: z.string() }),
      fn: findPage,
    });
    const fakes = createFakeConnectorClients(mounted, {
      docs: { search: () => Promise.resolve({ results: [{ title: "a" }] }) },
    });
    expect(await findPage({ title: "a" }, { connectors: fakes })).toEqual({
      count: 1,
    });
  });

  test("a value under connectors that isn't a connector throws", () => {
    expect(() =>
      defineCodeStep({
        key: "s",
        name: "S",
        connectors: {
          docs: { type: "ref", name: "notion" } as unknown as typeof notion,
        },
        fn: () => ({}),
      }),
    ).toThrow("connectors.docs: expected a value from defineConnector().");
  });
});

describe("validateDefinitionSpecs — code steps with MCP servers", () => {
  const base = toStepSpec(
    defineCodeStep({
      key: "sync",
      name: "Sync",
      connectors: { db: postgres },
      fn: () => ({}),
    }),
  );

  test("a cli check on a code spec is rejected", () => {
    const spec: StepDefinitionSpec = {
      ...base,
      healthChecksJson: [
        { kind: "cli", name: "node", command: ["node", "-v"] },
      ],
    };
    const issues = validateDefinitionSpecs([spec]);
    expect(issues.map(({ check, severity }) => ({ check, severity }))).toEqual([
      { check: "health-check-code-step", severity: "error" },
    ]);
    expect(issues[0]?.message).toContain(
      'Step "sync" health check #1 ("node") is a cli check',
    );
  });

  test("a plugin tool check (no mcp) on a code spec is rejected", () => {
    const spec: StepDefinitionSpec = {
      ...base,
      healthChecksJson: [{ kind: "tool", tool: "bash" }],
    };
    const issues = validateDefinitionSpecs([spec]);
    expect(issues.map((issue) => issue.check)).toEqual([
      "health-check-code-step",
    ]);
    expect(issues[0]?.message).toContain("names no MCP server");
  });

  test("a tool check naming a server the step doesn't declare is rejected", () => {
    const spec: StepDefinitionSpec = {
      ...base,
      healthChecksJson: [{ kind: "tool", mcp: "other", tool: "ping" }],
    };
    expect(validateDefinitionSpecs([spec]).map((issue) => issue.check)).toEqual(
      ["health-check-mcp-server"],
    );
  });

  test("an agent step may still carry cli and plugin tool checks", () => {
    const spec: StepDefinitionSpec = {
      ...base,
      kind: "user_defined",
      prompt: "go",
      entrypoint: undefined,
      healthChecksJson: [
        { kind: "cli", command: ["node", "-v"] },
        { kind: "tool", tool: "bash" },
      ],
    };
    expect(validateDefinitionSpecs([spec])).toEqual([]);
  });
});

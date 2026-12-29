import { describe, expect, expectTypeOf, test } from "bun:test";
import { z } from "zod";
import { CONNECTORS, defineConnector, Mcp } from "../src/connectors";
import { summarizeStep } from "../src/contracts/pipeline-document";
import {
  defineCodeStep,
  defineStep,
  Env,
  failStep,
  McpUnavailableError,
  mcpTool,
  mcpToolCatalog,
  toStepSpec,
  type ConnectorClients,
  type StepDefinitionSpec,
} from "../src/steps";
import { createFakeConnectorClients } from "../src/testing";
import { validateDefinitionSpecs } from "../src/validation";

const tools = mcpToolCatalog({
  source: { server: "svc" },
  tools: {
    search: mcpTool({
      name: "svc-search",
      input: z.object({ query: z.string() }),
      output: z.object({ hits: z.number() }),
    }),
  },
});

const base = (id: string) => ({ id, label: id, description: `The ${id}.` });

const svc = defineConnector({
  ...base("svc"),
  backend: Mcp.remote("https://mcp.svc.test/mcp"),
  healthChecks: { ping: { tool: "ping" } },
  tools,
});

const library = defineConnector(base("lib"));

const agentStep = (fields: Record<string, unknown>): StepDefinitionSpec =>
  toStepSpec(
    defineStep({
      key: "triage",
      name: "Triage",
      agentPrompt: "Go.",
      ...fields,
    }),
  );

describe("defineStep — connectors", () => {
  test("compiles each connector's server and checks under its key", () => {
    const spec = agentStep({ connectors: { docs: svc, wiki: svc } });
    expect(spec.opencodeMcpJson).toEqual({
      docs: { type: "remote", url: "https://mcp.svc.test/mcp" },
      wiki: { type: "remote", url: "https://mcp.svc.test/mcp" },
    });
    expect(spec.healthChecksJson).toMatchObject([
      { mcp: "docs", name: "docs.ping", tool: "ping" },
      { mcp: "wiki", name: "wiki.ping", tool: "ping" },
    ]);
    expect(validateDefinitionSpecs([spec])).toEqual([]);
  });

  test("the removed mcps field is refused", () => {
    expect(() => agentStep({ mcps: { docs: svc } })).toThrow(
      /Step "triage": mcps is not supported\. .*connectors/,
    );
  });

  test("a connector without a backend can't be mounted", () => {
    expect(() =>
      defineStep({
        key: "triage",
        name: "Triage",
        agentPrompt: "Go.",
        // @ts-expect-error a library connector has no backend
        connectors: { lib: library },
      }),
    ).toThrow(
      'Step "triage" connectors.lib: defineConnector "lib" has no backend, so it can\'t be mounted.',
    );
  });

  test("an agent step refuses Env.basic headers on a connector", () => {
    const jira = defineConnector({
      ...base("jira"),
      backend: Mcp.remote("https://jira.test/mcp", {
        headers: {
          Authorization: Env.basic(
            Env.inherit({ from: "JIRA_EMAIL" }),
            Env.secret("JIRA_TOKEN"),
          ),
        },
      }),
    });
    expect(() => agentStep({ connectors: { jira } })).toThrow(
      /Step "triage" connectors\.jira: headers use \{basic:/,
    );
  });
});

describe("defineCodeStep — connectors", () => {
  test("context.connectors is typed from the connector's catalog", () => {
    defineCodeStep({
      key: "typed",
      name: "Typed",
      connectors: { docs: svc },
      fn: (_input, context) => {
        expectTypeOf(context.connectors).toEqualTypeOf<
          ConnectorClients<{ docs: typeof svc }>
        >();
        expectTypeOf(context.connectors.docs.search)
          .parameter(0)
          .toEqualTypeOf<{ query: string }>();
        expectTypeOf(
          context.connectors.docs.search,
        ).returns.resolves.toEqualTypeOf<{ hits: number }>();
        // @ts-expect-error context.mcp was removed
        void context.mcp;
        // @ts-expect-error "missing" isn't one of the step's connectors
        void context.connectors.missing;
        return {};
      },
    });
  });

  test("a step without connectors has no context.connectors", () => {
    defineCodeStep({
      key: "plain",
      name: "Plain",
      fn: (_input, context) => {
        // @ts-expect-error no connectors
        void context.connectors;
        return {};
      },
    });
  });

  test("a library connector is a type error and a definition-time error", () => {
    expect(() =>
      defineCodeStep({
        key: "lib",
        name: "Lib",
        // @ts-expect-error a library connector has no backend
        connectors: { lib: library },
        fn: () => ({}),
      }),
    ).toThrow(/connectors\.lib: defineConnector "lib" has no backend/);
  });

  test("fn stays unit-testable with fake clients passed as context.connectors", async () => {
    const count = async (
      input: { query: string },
      context: { connectors: ConnectorClients<{ docs: typeof svc }> },
    ) => context.connectors.docs.search({ query: input.query });
    const connectors = createFakeConnectorClients(
      { docs: svc },
      { docs: { search: ({ query }) => ({ hits: query.length }) } },
    );
    expect(await count({ query: "abc" }, { connectors })).toEqual({ hits: 3 });
  });

  test("the entrypoint adds connectors to the worker's context", async () => {
    let seen: { artifactsDir: string; hasClient: boolean } | undefined;
    const spec = toStepSpec(
      defineCodeStep({
        key: "ctx",
        name: "Ctx",
        connectors: { docs: svc },
        fn: (_input, context) => {
          seen = {
            artifactsDir: context.artifactsDir,
            hasClient: typeof context.connectors.docs.search === "function",
          };
          return { ok: true };
        },
      }),
    );
    const result = await spec.entrypoint?.fn(
      {},
      { artifactsDir: "/a", fail: failStep },
    );
    expect(result).toEqual({ ok: true });
    expect(seen).toEqual({ artifactsDir: "/a", hasClient: true });
  });

  test("compiles the connectors into the step's servers and checks", () => {
    const spec = toStepSpec(
      defineCodeStep({
        key: "sync",
        name: "Sync",
        connectors: { docs: svc },
        fn: () => ({}),
      }),
    );
    expect(spec.opencodeMcpJson).toEqual({
      docs: { type: "remote", url: "https://mcp.svc.test/mcp" },
    });
    expect(spec.healthChecksJson).toMatchObject([
      { mcp: "docs", tool: "ping" },
    ]);
    expect(validateDefinitionSpecs([spec])).toEqual([]);
  });

  test("the removed mcps field is refused", () => {
    expect(() =>
      defineCodeStep({
        key: "sync",
        name: "Sync",
        ...({ mcps: { docs: svc } } as object),
        fn: () => ({}),
      }),
    ).toThrow(/Step "sync": mcps is not supported\./);
  });
});

describe("summarizeStep — connectors", () => {
  test("a catalog connector mounted under connectors is summarized by id", () => {
    const spec = agentStep({ connectors: { gh: CONNECTORS.github } });
    expect(summarizeStep(spec).connectors).toEqual([
      { id: "github", server: "gh" },
    ]);
  });
});

describe("createFakeConnectorClients — connectors", () => {
  test("a missing fake names the connector key", async () => {
    const clients = createFakeConnectorClients({ docs: svc });
    let failure: Error | undefined;
    try {
      await clients.docs.search({ query: "x" });
    } catch (error) {
      failure = error as Error;
    }
    expect(failure).toBeInstanceOf(McpUnavailableError);
    expect(failure?.message).toBe(
      "MCP tool docs.svc-search has no fake. Add docs.search to createFakeConnectorClients(...).",
    );
  });

  test("a library connector is refused", () => {
    expect(() =>
      // @ts-expect-error a library connector has no backend
      createFakeConnectorClients({ lib: library }),
    ).toThrow(/connectors\.lib: defineConnector "lib" has no backend/);
  });
});

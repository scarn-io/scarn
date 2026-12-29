import { describe, expect, expectTypeOf, test } from "bun:test";
import { z } from "zod";
import {
  connectorCatalog,
  defineConnector,
  isConnector,
  Mcp,
  resolveConnectorChecks,
} from "../src/connectors";
import { defineStep, mcpTool, mcpToolCatalog, toStepSpec } from "../src/steps";
import { notionTools } from "./mcp-tool-step-fixtures";
import { authoringError } from "./test-support";

const base = {
  label: "Acme",
  description: "Read Acme.",
} as const;

const pingTools = mcpToolCatalog({
  source: { server: "acme" },
  tools: { ping: mcpTool({ name: "ping", input: z.object({}) }) },
});

const acme = defineConnector({
  ...base,
  id: "acme-cloud",
  backend: Mcp.remote("https://mcp.acme.test/mcp"),
  tools: notionTools,
});

const local = defineConnector({
  ...base,
  id: "ops",
  backend: Mcp.local(["ops-mcp"]),
  healthChecks: { ping: { tool: "ping" }, list: { tool: "list" } },
});

const library = defineConnector({ ...base, id: "lib" });

describe("the connector value", () => {
  test("is frozen and holds its fields", () => {
    expect(Object.isFrozen(acme)).toBe(true);
    expect(acme.id).toBe("acme-cloud");
    expect(acme.overrides).toEqual([]);
    expect(local.backend).toEqual({ type: "mcp-local", command: ["ops-mcp"] });
    expect(library.backend).toBeUndefined();
    expect("mcp" in local).toBe(false);
  });

  test("tools holds one tool reference per catalog entry, pointing at the connector", () => {
    expect(Object.keys(acme.tools)).toEqual(["search", "createPages"]);
    expect(acme.tools.search.tool).toBe(notionTools.tools.search);
    expect(acme.tools.search.handle).toBe(acme);
    expect(Object.isFrozen(acme.tools)).toBe(true);
    expect("tools" in local).toBe(false);
    // @ts-expect-error no catalog bound
    void local.tools;
  });

  test("a tool step's default key is <connector id>-<tool> in kebab case", () => {
    const step = toStepSpec(acme.tools.search.step());
    expect(step.key).toBe("acme-cloud-notion-search");
    expect(step.toolCall?.server).toBe("acme-cloud");
    expect(toStepSpec(acme.tools.search.step({ key: "find" })).key).toBe(
      "find",
    );
  });

  test("a backend connector's tool step mounts the connector under its id", () => {
    const bound = local.disableAllChecks().withTools(pingTools);
    const step = toStepSpec(bound.tools.ping.step());
    expect(step.key).toBe("ops-ping");
    expect(step.opencodeMcpJson).toEqual({
      ops: { type: "local", command: ["ops-mcp"] },
    });
  });
});

describe("check methods", () => {
  test.each([
    ["overrideCheck", () => local.overrideCheck("ping", { severity: "warn" })],
    ["disableCheck", () => local.disableCheck("ping")],
    ["enableCheck", () => local.enableCheck("ping")],
    ["addCheck", () => local.addCheck("extra", { tool: "extra" })],
    ["disableAllChecks", () => local.disableAllChecks()],
  ])("%s returns a new frozen connector with the same fields", (_, build) => {
    const next = build();
    expect(next).not.toBe(local);
    expect(Object.isFrozen(next)).toBe(true);
    expect(isConnector(next)).toBe(true);
    expect(next.id).toBe(local.id);
    expect(next.backend).toBe(local.backend);
    expect(next.healthChecks).toBe(local.healthChecks);
    expect(next.overrides).toHaveLength(1);
    expect(local.overrides).toHaveLength(0);
  });

  test("the op log resolves in order", () => {
    const edited = local
      .overrideCheck("ping", { timeoutSeconds: 5 })
      .disableCheck("list")
      .addCheck("extra", { tool: "extra" });
    expect(resolveConnectorChecks(edited)).toEqual([
      {
        name: "ping",
        check: { tool: "ping", timeoutSeconds: 5 },
        enabled: true,
      },
      { name: "list", check: { tool: "list" }, enabled: false },
      { name: "extra", check: { tool: "extra" }, enabled: true },
    ]);
  });

  test("rejects an unknown check, a duplicate addCheck and a bad patch", () => {
    expect(authoringError(() => local.disableCheck("nope")).code).toBe(
      "CONNECTOR_CHECK_UNKNOWN",
    );
    expect(
      authoringError(() => local.addCheck("ping", { tool: "ping" })).code,
    ).toBe("CONNECTOR_CHECK_DUPLICATE");
    expect(
      authoringError(() =>
        local.overrideCheck("ping", { enabled: false } as never),
      ).code,
    ).toBe("CONNECTOR_CHECK_INVALID");
  });

  test("keeps the catalog and rebinds the tool references", () => {
    const disabled = acme.disableAllChecks();
    expect(disabled.tools.search.handle).toBe(disabled);
    expect(connectorCatalog(disabled)).toBe(notionTools);
  });

  test("check edits reach the compiled step and keep the catalog", () => {
    const withChecks = defineConnector({
      ...base,
      id: "svc",
      backend: Mcp.local(["svc"]),
      healthChecks: { ping: { tool: "ping" } },
      tools: pingTools,
    });
    const mounted = (connector: typeof withChecks) =>
      toStepSpec(
        defineStep({
          key: "s",
          name: "S",
          agentPrompt: "Go.",
          connectors: { svc: connector },
        }),
      ).healthChecksJson;
    expect(mounted(withChecks)).toMatchObject([{ mcp: "svc", tool: "ping" }]);
    const disabled = withChecks.disableCheck("ping");
    expect(mounted(disabled)).toBeNull();
    expect(connectorCatalog(disabled)).toBe(pingTools);
    expect(connectorCatalog(disabled.withTools(notionTools))).toBe(notionTools);
    expect(toStepSpec(disabled.tools.ping.step()).key).toBe("svc-ping");
  });
});

describe("withTools", () => {
  test("binds a catalog, replacing any earlier one", () => {
    const bound = local.withTools(pingTools);
    expect(Object.keys(bound.tools)).toEqual(["ping"]);
    expect(bound.tools.ping.handle).toBe(bound);
    expect(connectorCatalog(bound)).toBe(pingTools);
    expectTypeOf(bound.tools).toHaveProperty("ping");
    const replaced = acme.withTools(pingTools);
    expect(Object.keys(replaced.tools)).toEqual(["ping"]);
    // @ts-expect-error the earlier catalog's tools are gone
    void replaced.tools.search;
  });

  test("rejects a non-catalog and a connector with nothing to serve tools", () => {
    expect(
      authoringError(() => local.withTools({ tools: {} } as never)).code,
    ).toBe("CONNECTOR_CATALOG_INVALID");
    expect(authoringError(() => library.withTools(pingTools)).code).toBe(
      "CONNECTOR_TOOLS_NO_BACKEND",
    );
  });
});

describe("isConnector and connectorCatalog", () => {
  test("isConnector is true for backend and library connectors only", () => {
    expect(isConnector(acme)).toBe(true);
    expect(isConnector(local)).toBe(true);
    expect(isConnector(library)).toBe(true);
    expect(isConnector({ ...acme })).toBe(false);
    expect(isConnector(null)).toBe(false);
  });

  test("connectorCatalog reads the bound catalog", () => {
    expect(connectorCatalog(acme)).toBe(notionTools);
    expect(connectorCatalog(local)).toBeUndefined();
  });
});

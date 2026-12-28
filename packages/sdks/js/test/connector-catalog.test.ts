import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  connectorById,
  connectorConfigProblems,
  connectorServerUrls,
  connectorTemplateNames,
  CONNECTORS,
  datadog,
  datadogConnector,
  defineConnector,
  github,
  healthchecks,
  healthchecksConnector,
  isSetOnEachMachine,
  listConnectors,
  notion,
  offeredSignInMethods,
  playwright,
  resolveConnectorUrl,
  type DefineConnectorConfig,
} from "../src/connectors";
import {
  isMcpHandle,
  mcpHandleCatalog,
  type McpHandle,
  mcpTool,
  mcpToolCatalog,
  z,
} from "../src/definitions/steps";
import {
  mcpToolCatalogFileName,
  parseMcpToolLock,
  mcpToolLockFileName,
} from "../src/mcp-tools/codegen";

const TOOLS_DIR = join(import.meta.dir, "../src/connectors/tools");

/**
 * Connectors whose servers need a sign-in to list tools, so their catalogs
 * are still empty. Remove an id once its tools are pulled.
 */
const NOT_PULLED_YET = new Set([
  "airtable",
  "atlassian",
  "cloudflare-observability",
  "datadog",
  "github",
  "gitlab",
  "grafana",
  "linear",
  "neon",
  "netlify",
  "notion",
  "pagerduty",
  "posthog",
  "sentry",
  "slack",
  "stripe",
  "supabase",
  "vercel",
]);

function remoteServer(handle: McpHandle) {
  if (handle.type !== "remote") throw new Error(`${handle.name} is not remote`);
  return handle.server;
}

const emptyTools = mcpToolCatalog({ source: { server: "acme" }, tools: {} });

const acme = (overrides: Record<string, unknown> = {}) =>
  ({
    id: "acme",
    label: "Acme",
    description: "Acme",
    options: {
      region: {
        label: "Region",
        default: "us",
        choices: { us: "US", eu: "EU" },
      },
    },
    server: { type: "remote", url: "https://{region}.acme.test/mcp" },
    methods: {
      key: {
        type: "apiKey",
        label: "API key",
        fields: { token: { label: "Token", env: "ACME_TOKEN" } },
        headers: { Authorization: "Bearer {token}", "X-Region": "{region}" },
      },
    },
    tools: emptyTools,
    ...overrides,
  }) as DefineConnectorConfig & { server: { type: "remote"; url: string } };

describe("the connector catalog", () => {
  test("lists the managed presets plus datadog, playwright, github and slack", () => {
    expect(Object.keys(CONNECTORS).sort()).toEqual([
      "airtable",
      "atlassian",
      "cloudflare-observability",
      "datadog",
      "discord",
      "github",
      "gitlab",
      "google-docs",
      "google-sheets",
      "google-slides",
      "grafana",
      "healthchecks",
      "linear",
      "neon",
      "netlify",
      "notion",
      "pagerduty",
      "playwright",
      "posthog",
      "sentry",
      "slack",
      "stripe",
      "supabase",
      "vercel",
    ]);
    expect(connectorById("datadog")).toBe(datadogConnector);
    expect(connectorById("nope")).toBeUndefined();
  });

  for (const connector of listConnectors()) {
    describe(connector.id, () => {
      test("is keyed by its id and is valid", () => {
        expect(connectorById(connector.id)).toBe(connector);
        expect(connectorConfigProblems(connector)).toEqual([]);
      });

      test("its URL and header templates name only its options and fields", () => {
        const options = new Set(Object.keys(connector.options));
        const server = connector.server;
        const template =
          server?.type === "remote"
            ? server.url
            : server?.type === "http"
              ? server.baseUrl
              : undefined;
        for (const name of connectorTemplateNames(template ?? "")) {
          expect(options.has(name)).toBe(true);
        }
        for (const method of Object.values(connector.methods)) {
          if (method.type !== "apiKey") continue;
          const allowed = new Set([...options, ...Object.keys(method.fields)]);
          for (const template of Object.values(method.headers)) {
            for (const name of connectorTemplateNames(template)) {
              expect(allowed.has(name)).toBe(true);
            }
          }
        }
      });

      if (connector.server !== undefined) {
        test("has pulled tools, or is listed as not pulled yet", () => {
          const tools = Object.keys(connector.tools?.tools ?? {});
          const lockPath = join(TOOLS_DIR, mcpToolLockFileName(connector.id));
          if (NOT_PULLED_YET.has(connector.id)) {
            expect(tools).toEqual([]);
            expect(existsSync(lockPath)).toBe(false);
            expect(
              readFileSync(
                join(TOOLS_DIR, mcpToolCatalogFileName(connector.id)),
                "utf8",
              ),
            ).toStartWith("// NOT PULLED YET");
            return;
          }
          expect(tools.length).toBeGreaterThan(0);
          const lock = parseMcpToolLock(readFileSync(lockPath, "utf8"));
          expect(connector.tools?.source).toEqual({
            server: connector.id,
            lockHash: lock.hash,
          });
        });

        test("exports a handle with its tools and, when it signs in, its connection", () => {
          const handle = connector.mcp;
          expect(handle === undefined ? false : isMcpHandle(handle)).toBe(true);
          if (handle === undefined) return;
          expect(handle.name).toBe(connector.id);
          expect(Object.keys(mcpHandleCatalog(handle)?.tools ?? {})).toEqual(
            Object.keys(connector.tools?.tools ?? {}),
          );
          if (handle.type === "remote") {
            expect(handle.server.auth).toEqual({ connection: connector.id });
            expect(handle.server.url).toBe(
              resolveConnectorUrl(connector) ?? "",
            );
          } else {
            expect(isSetOnEachMachine(connector)).toBe(true);
          }
        });
      }
    });
  }

  test("datadog offers its key methods, not oauth yet", () => {
    expect(offeredSignInMethods(datadogConnector).map(([id]) => id)).toEqual([
      "token",
      "keys",
    ]);
    expect(datadogConnector.methods.oauth).toEqual({
      type: "oauth",
      offered: false,
    });
  });

  test("datadog's site picks its server URL", () => {
    expect(remoteServer(datadog).url).toBe("https://mcp.datadoghq.com/v1/mcp");
    expect(
      resolveConnectorUrl(datadogConnector, { site: "us5.datadoghq.com" }),
    ).toBe("https://mcp.us5.datadoghq.com/v1/mcp");
    expect(connectorServerUrls(datadogConnector)).toHaveLength(7);
    expect(() =>
      resolveConnectorUrl(datadogConnector, { site: "evil.test" }),
    ).toThrow('has no choice "evil.test"');
  });

  test("healthchecks is an http connector on Healthchecks.io's API", () => {
    expect(healthchecksConnector.server).toMatchObject({
      type: "http",
      baseUrl: "https://healthchecks.io/api/v3",
    });
    expect(remoteServer(healthchecks)).toEqual({
      url: "https://healthchecks.io/api/v3",
      auth: { connection: "healthchecks" },
    });
    expect(connectorServerUrls(healthchecksConnector)).toEqual([
      "https://healthchecks.io/api/v3",
    ]);
    expect(isSetOnEachMachine(healthchecksConnector)).toBe(false);
    expect(healthchecks.tools.listChecks.tool.name).toBe("list_checks");
  });

  test("handles are importable by id", () => {
    expect(remoteServer(notion)).toEqual({
      url: "https://mcp.notion.com/mcp",
      auth: { connection: "notion" },
    });
    expect(remoteServer(github).auth).toEqual({ connection: "github" });
    expect(playwright.type).toBe("local");
    expect(playwright.tools.browserNavigate.tool.name).toBe("browser_navigate");
  });
});

describe("defineConnector", () => {
  test("accepts a valid connector", () => {
    const connector = defineConnector(acme());
    expect(connector.mcp.type).toBe("remote");
    expect(connectorServerUrls(connector)).toEqual([
      "https://us.acme.test/mcp",
      "https://eu.acme.test/mcp",
    ]);
  });

  test("a connector without a server has no handle", () => {
    const connector = defineConnector({
      id: "jira",
      label: "Jira",
      description: "Jira",
      methods: { oauth: { type: "oauth" } },
    });
    expect(connector.mcp).toBeUndefined();
  });

  test.each([
    [
      "a URL template that isn't an option",
      acme({ server: { type: "remote", url: "https://{zone}.acme.test/mcp" } }),
      "server.url: {zone} is not an option",
    ],
    [
      "a header template that isn't a field or option",
      acme({
        methods: {
          key: {
            type: "apiKey",
            label: "Key",
            fields: { token: { label: "Token", env: "ACME_TOKEN" } },
            headers: { Authorization: "Bearer {token}", X: "{secret}" },
          },
        },
      }),
      "{secret} is not a field or option",
    ],
    [
      "an option and a field sharing a name",
      acme({
        methods: {
          key: {
            type: "apiKey",
            label: "Key",
            fields: { region: { label: "Region", env: "ACME_REGION" } },
            headers: { Authorization: "Bearer {region}" },
          },
        },
      }),
      'shares its name with option "region"',
    ],
    [
      "a default that isn't a choice",
      acme({
        options: {
          region: { label: "Region", default: "ap", choices: { us: "US" } },
        },
      }),
      'default "ap" is not a choice',
    ],
    [
      "a local server with a sign-in",
      acme({
        options: {},
        server: { type: "local", command: ["acme-mcp"] },
        methods: { oauth: { type: "oauth" } },
      }),
      "a local server can't use a connection",
    ],
    [
      "no offered method",
      acme({ methods: { oauth: { type: "oauth", offered: false } } }),
      "methods must offer at least one",
    ],
    [
      "a server without tools",
      acme({ tools: undefined }),
      "needs its tool catalog",
    ],
  ])("rejects %s", (_, config, message) => {
    expect(() => defineConnector(config as never)).toThrow(message);
  });

  test("tools bind to the handle", () => {
    const tools = mcpToolCatalog({
      source: { server: "acme" },
      tools: { ping: mcpTool({ name: "ping", input: z.object({}) }) },
    });
    const connector = defineConnector({
      ...acme(),
      server: { type: "remote", url: "https://{region}.acme.test/mcp" },
      tools,
    });
    expect(connector.mcp.tools.ping.tool.name).toBe("ping");
  });
});

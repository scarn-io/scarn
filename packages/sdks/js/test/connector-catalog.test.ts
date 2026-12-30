import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  connectionAuthHint,
  connectorById,
  connectorCatalog,
  connectorConfigProblems,
  connectorServerUrls,
  connectorTemplateNames,
  CONNECTORS,
  datadog,
  datadogConnector,
  defineConnector,
  github,
  githubMcp,
  githubMcpConnector,
  healthchecks,
  healthchecksConnector,
  isSetOnEachMachine,
  listConnectors,
  Mcp,
  notion,
  notionConnector,
  connectorSignInMethods,
  connectorSignsIn,
  playwright,
  playwrightConnector,
  resolveConnectorUrl,
  type Connector,
  type DefineConnectorConfig,
} from "../src/connectors";
import { connectorUrlTemplate } from "../src/connectors/connector-urls";
import { mcpTool, mcpToolCatalog, z } from "../src/steps";
import { compileConnector } from "../src/steps/compile-connectors";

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
  "github-mcp",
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

function server(connector: Connector) {
  return compileConnector(connector.id, connector).server;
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
    backend: Mcp.remote("https://{region}.acme.test/mcp"),
    auth: {
      key: {
        type: "apiKey",
        label: "API key",
        fields: { token: { label: "Token", env: "ACME_TOKEN" } },
        headers: { Authorization: "Bearer {token}", "X-Region": "{region}" },
      },
    },
    tools: emptyTools,
    ...overrides,
  }) as DefineConnectorConfig & {
    backend: ReturnType<typeof Mcp.remote>;
    tools: typeof emptyTools;
  };

describe("the connector catalog", () => {
  test("lists the managed presets plus datadog, playwright, github-mcp and slack", () => {
    expect(Object.keys(CONNECTORS).sort()).toEqual([
      "airtable",
      "atlassian",
      "cloudflare-observability",
      "datadog",
      "discord",
      "github-app",
      "github-mcp",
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
    expect(connectorById("github")).toBe(githubMcpConnector);
    expect(connectorById("nope")).toBeUndefined();
    expect(connectorById("toString")).toBeUndefined();
  });

  for (const connector of listConnectors()) {
    describe(connector.id, () => {
      test("is keyed by its id and is valid", () => {
        expect(connectorById(connector.id)).toBe(connector);
        expect(connectorConfigProblems(connector)).toEqual([]);
      });

      test("its URL and header templates name only its options and fields", () => {
        const options = new Set(Object.keys(connector.options));
        const template = connectorUrlTemplate(connector);
        for (const name of connectorTemplateNames(template ?? "")) {
          expect(options.has(name)).toBe(true);
        }
        for (const method of Object.values(connector.auth ?? {})) {
          if (method.type !== "apiKey") continue;
          const allowed = new Set([...options, ...Object.keys(method.fields)]);
          for (const template of Object.values(method.headers)) {
            for (const name of connectorTemplateNames(template)) {
              expect(allowed.has(name)).toBe(true);
            }
          }
        }
      });

      if (connector.backend !== undefined) {
        test("has pulled tools, or is listed as not pulled yet", () => {
          const tools = Object.keys(connectorCatalog(connector)?.tools ?? {});
          const lockPath = join(TOOLS_DIR, `${connector.id}.lock.json`);
          if (NOT_PULLED_YET.has(connector.id)) {
            expect(tools).toEqual([]);
            expect(existsSync(lockPath)).toBe(false);
            expect(
              readFileSync(join(TOOLS_DIR, `${connector.id}.tools.ts`), "utf8"),
            ).toStartWith("// NOT PULLED YET");
            return;
          }
          expect(tools.length).toBeGreaterThan(0);
          const lock = JSON.parse(readFileSync(lockPath, "utf8")) as {
            hash: string;
          };
          expect(connectorCatalog(connector)?.source).toEqual({
            server: connector.id,
            lockHash: lock.hash,
          });
        });

        test("compiles to its server and, when it signs in, its connection", () => {
          const compiled = server(connector);
          if (compiled.type === "remote") {
            expect(compiled.auth).toEqual({ connection: connector.id });
            expect(compiled.url).toBe(resolveConnectorUrl(connector) ?? "");
          } else {
            expect(isSetOnEachMachine(connector)).toBe(true);
          }
        });
      }
    });
  }

  test("datadog lists oauth first, then its key methods", () => {
    expect(connectorSignInMethods(datadogConnector).map(([id]) => id)).toEqual([
      "oauth",
      "token",
      "keys",
    ]);
    expect(datadogConnector.auth?.oauth).toEqual({ type: "oauth" });
  });

  test("a local connector has no auth and doesn't sign in", () => {
    expect(playwrightConnector.auth).toBeUndefined();
    expect(connectorSignsIn(playwrightConnector)).toBe(false);
    expect(connectorSignInMethods(playwrightConnector)).toEqual([]);
  });

  test("datadog's site picks its server URL", () => {
    expect(server(datadog)).toHaveProperty(
      "url",
      "https://mcp.datadoghq.com/v1/mcp",
    );
    expect(
      resolveConnectorUrl(datadogConnector, { site: "us5.datadoghq.com" }),
    ).toBe("https://mcp.us5.datadoghq.com/v1/mcp");
    expect(connectorServerUrls(datadogConnector)).toHaveLength(7);
    expect(() =>
      resolveConnectorUrl(datadogConnector, { site: "evil.test" }),
    ).toThrow('has no choice "evil.test"');
  });

  test("healthchecks is an http connector on Healthchecks.io's API", () => {
    expect(healthchecksConnector.backend).toMatchObject({
      type: "http-api",
      baseUrl: "https://healthchecks.io/api/v3",
    });
    expect(server(healthchecks)).toEqual({
      type: "remote",
      url: "https://healthchecks.io/api/v3",
      auth: { connection: "healthchecks" },
    });
    expect(connectorServerUrls(healthchecksConnector)).toEqual([
      "https://healthchecks.io/api/v3",
    ]);
    expect(isSetOnEachMachine(healthchecksConnector)).toBe(false);
    expect(healthchecks.tools.listChecks.tool.name).toBe("list_checks");
  });

  test("connectors are importable by short name", () => {
    expect(notion).toBe(notionConnector);
    expect(server(notion)).toEqual({
      type: "remote",
      url: "https://mcp.notion.com/mcp",
      auth: { connection: "notion" },
    });
    expect(server(githubMcp)).toMatchObject({
      auth: { connection: "github-mcp" },
    });
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- checks the alias
    expect(github).toBe(githubMcp);
    expect(server(playwright).type).toBe("local");
    expect(playwright.tools.browserNavigate.tool.name).toBe("browser_navigate");
  });
});

describe("defineConnector", () => {
  test("accepts a valid connector", () => {
    const connector = defineConnector(acme());
    expect(server(connector).type).toBe("remote");
    expect(connectorServerUrls(connector)).toEqual([
      "https://us.acme.test/mcp",
      "https://eu.acme.test/mcp",
    ]);
  });

  test("a connector without a backend can't be compiled", () => {
    const connector = defineConnector({
      id: "jira",
      label: "Jira",
      description: "Jira",
      auth: { oauth: { type: "oauth" } },
    });
    expect("mcp" in connector).toBe(false);
    expect(() => server(connector)).toThrow("has no backend");
  });

  test.each([
    [
      "a URL template that isn't an option",
      acme({ backend: Mcp.remote("https://{zone}.acme.test/mcp") }),
      "backend.url: {zone} is not an option",
    ],
    [
      "a header template that isn't a field or option",
      acme({
        auth: {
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
        auth: {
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
      "a local backend with a sign-in",
      acme({
        options: {},
        backend: Mcp.local(["acme-mcp"]),
        auth: { oauth: { type: "oauth" } },
      }),
      "an mcp-local backend can't use a connection",
    ],
    [
      "a local backend with an apiKey method",
      acme({
        options: {},
        backend: Mcp.local(["acme-mcp"]),
        auth: {
          key: {
            type: "apiKey",
            label: "Key",
            fields: { token: { label: "Token", env: "ACME_TOKEN" } },
            headers: { Authorization: "Bearer {token}" },
          },
        },
      }),
      "auth.key: an mcp-local backend can't use a connection",
    ],
    ["an empty auth", acme({ auth: {} }), "auth must list at least one method"],
    [
      "tools without a backend",
      acme({ backend: undefined }),
      "tools need a backend",
    ],
  ])("rejects %s", (_, config, message) => {
    expect(() => defineConnector(config as never)).toThrow(message);
  });

  test("tools bind to the connector", () => {
    const tools = mcpToolCatalog({
      source: { server: "acme" },
      tools: { ping: mcpTool({ name: "ping", input: z.object({}) }) },
    });
    const connector = defineConnector({
      ...acme(),
      tools,
    });
    expect(connector.tools.ping.tool.name).toBe("ping");
    expect(connector.tools.ping.handle).toBe(connector);
  });
});

describe("connectionAuthHint", () => {
  test("names the catalog connector's handle for a catalog id", () => {
    expect(connectionAuthHint("google-docs", "https://docs.example/mcp")).toBe(
      'Add the catalog connector googleDocs (from "@scarn/sdk/connectors") to the step\'s connectors instead.',
    );
  });

  test("suggests a defineConnector with the connection's id and URL otherwise", () => {
    expect(connectionAuthHint("acme-docs", "https://acme.test/mcp")).toBe(
      'Add defineConnector({ id: "acme-docs", backend: Mcp.remote("https://acme.test/mcp"), auth: { … } }) to the step\'s connectors instead.',
    );
  });
});

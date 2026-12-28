import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { z } from "zod";
import {
  Auth,
  defineConnector,
  Http,
  Mcp,
  type Connector,
} from "../src/connectors";
import {
  compileConnector,
  compileConnectors,
} from "../src/definitions/steps/compile-connectors";
import {
  Env,
  mcpTool,
  mcpToolCatalog,
  toStepSpec,
} from "../src/definitions/steps";
import { GOLDEN_FIXTURE_DIR } from "./compile-connectors-golden";
import { ACME_BILLING_OPERATIONS } from "./fixtures/http-connector";

const fixture = (name: string): unknown =>
  JSON.parse(
    readFileSync(new URL(`${name}.json`, GOLDEN_FIXTURE_DIR), "utf8"),
  ) as unknown;

const base = (id: string) => ({ id, label: id, description: `The ${id}.` });

/** The connectors equivalent to `DEFINE_MCP_CASES`, by fixture name. */
const CONNECTOR_CASES: Record<
  string,
  { key: string; connector: () => Connector }
> = {
  "remote-auth": {
    key: "vendor",
    connector: () =>
      defineConnector({
        ...base("vendor"),
        options: {
          region: {
            label: "Region",
            default: "eu",
            choices: { eu: "EU", us: "US" },
          },
        },
        auth: { oauth: Auth.oauth() },
        backend: Mcp.remote("https://{region}.mcp.vendor.test/mcp"),
        healthChecks: {
          ping: { tool: "ping" },
          search: { tool: "search", args: { q: "x" }, severity: "warn" },
        },
      })
        .overrideCheck("ping", { timeoutSeconds: 5 })
        .disableCheck("search")
        .addCheck("whoami", { tool: "whoami", serialGroup: "auth" }),
  },
  "remote-headers": {
    key: "svc",
    connector: () =>
      defineConnector({
        ...base("svc"),
        backend: Mcp.remote("https://mcp.svc.test/mcp", {
          headers: {
            "X-Token": Env.secret("VENDOR_TOKEN"),
            Authorization: Env.basic(
              Env.inherit({ from: "VENDOR_USER" }),
              Env.secret("VENDOR_PASS"),
            ),
            "X-Auth": Env.template`Bearer ${Env.secret("VENDOR_TOKEN")}`,
            "Notion-Version": "2022-06-28",
          },
          timeout: { startup: 10 },
        }),
      }),
  },
  local: {
    key: "pg",
    connector: () =>
      defineConnector({
        ...base("pg"),
        backend: Mcp.local(["pg-mcp", "--readonly"], {
          cwd: "/srv",
          environment: {
            PGAPPNAME: "scarn",
            REGION: Env.value({ value: "eu" }),
            HOME_DIR: Env.inherit(),
            OTHER: Env.inherit({ from: "HOST_OTHER", optional: true }),
            DATABASE_URI: Env.secret("DB_URL"),
          },
        }),
        healthChecks: { tables: { tool: "list_tables" } },
      }),
  },
  "ref-auth": {
    key: "gh",
    connector: () =>
      defineConnector({
        ...base("gh"),
        auth: { oauth: Auth.oauth() },
        backend: Mcp.ref("github"),
      }),
  },
  ref: {
    key: "linear",
    connector: () =>
      defineConnector({
        ...base("linear"),
        backend: Mcp.ref("linear", { timeout: { startup: 5 } }),
      }),
  },
  http: {
    key: "acme-billing",
    connector: () =>
      defineConnector({
        ...base("acme-billing"),
        options: {
          region: {
            label: "Region",
            default: "us",
            choices: { us: "US", eu: "EU" },
          },
        },
        auth: {
          key: Auth.apiKey({
            label: "API key",
            fields: { key: { label: "API key", env: "ACME_BILLING_KEY" } },
            headers: { "X-Api-Key": "{key}" },
          }),
        },
        backend: Http.api({
          baseUrl: "https://{region}.acme-billing.test/v1",
          operations: ACME_BILLING_OPERATIONS,
        }),
      }).addCheck("invoices", { tool: "list_invoices" }),
  },
};

describe("compileConnectors matches the defineMcp golden fixtures", () => {
  for (const [name, { key, connector }] of Object.entries(CONNECTOR_CASES)) {
    test(name, () => {
      expect(compileConnectors({ [key]: connector() }, "step")).toEqual(
        fixture(name) as never,
      );
    });
  }
});

describe("compileConnector — inline Env values", () => {
  const remote = (headers: Parameters<typeof Mcp.remote>[1]) =>
    defineConnector({
      ...base("svc"),
      backend: Mcp.remote("https://mcp.svc.test/mcp", headers),
    });

  test("the same value used twice is one entry", () => {
    const { server } = compileConnector(
      "svc",
      remote({
        headers: {
          "X-A": Env.secret("TOKEN_A"),
          "X-B": Env.template`Bearer ${Env.secret("TOKEN_A")}`,
        },
      }),
    );
    expect(server).toEqual({
      type: "remote",
      url: "https://mcp.svc.test/mcp",
      headers: { "X-A": "{env:TOKEN_A}", "X-B": "Bearer {env:TOKEN_A}" },
      workerVars: [
        {
          name: "TOKEN_A",
          source: "secret",
          secretName: "TOKEN_A",
          applies: "agent",
        },
      ],
    });
  });

  test("two different values compiling to one name throw, naming both places", () => {
    expect(() =>
      compileConnector(
        "svc",
        remote({
          headers: {
            "X-A": Env.secret("VENDOR_ID"),
            "X-B": Env.inherit({ from: "VENDOR_ID" }),
          },
        }),
      ),
    ).toThrow(
      /backend\.headers\.X-A and backend\.headers\.X-B both compile to the variable VENDOR_ID/,
    );
  });

  test("template text and Basic value parts become value variables", () => {
    const { server } = compileConnector(
      "svc",
      remote({
        headers: {
          "X-Path": Env.template`org/${Env.inherit({ from: "ORG" })}/v1`,
          Authorization: Env.basic(
            Env.value({ value: "bot", unsafeAllowStatic: true }),
            Env.secret("VENDOR_PASS"),
          ),
        },
      }),
    );
    expect(server).toMatchObject({
      headers: {
        "X-Path": "{env:X_PATH_TEXT_1}{env:ORG}{env:X_PATH_TEXT_2}",
        Authorization: "Basic {basic:AUTHORIZATION_USER:VENDOR_PASS}",
      },
    });
    expect(
      (server as { workerVars: { name: string }[] }).workerVars.map(
        (entry) => entry.name,
      ),
    ).toEqual([
      "X_PATH_TEXT_1",
      "ORG",
      "X_PATH_TEXT_2",
      "AUTHORIZATION_USER",
      "VENDOR_PASS",
    ]);
  });
});

describe("compileConnector — what can be mounted", () => {
  test("a connector without a backend can't be mounted", () => {
    expect(() =>
      compileConnectors({ lib: defineConnector(base("lib")) }, "step"),
    ).toThrow(
      'Step "step" connectors.lib: defineConnector "lib" has no backend, so it can\'t be mounted.',
    );
  });

  test("a value that isn't a connector is refused", () => {
    expect(() => compileConnector("x", {} as Connector)).toThrow(
      "connectors.x: expected a value from defineConnector().",
    );
  });

  test("a ref's disabled flag compiles through to the wire", () => {
    const connector = defineConnector({
      ...base("linear"),
      backend: Mcp.ref("linear", { disabled: false }),
    });
    expect(compileConnector("linear", connector).server).toEqual({
      type: "ref",
      disabled: false,
    });
  });
});

describe("tool steps from a backend connector", () => {
  test("mount the compiled connector under its id", () => {
    const connector = defineConnector({
      ...base("svc"),
      backend: Mcp.local(["svc-mcp"], {
        environment: { TOKEN: Env.secret("SVC_TOKEN") },
      }),
      tools: mcpToolCatalog({
        source: { server: "svc" },
        tools: { ping: mcpTool({ name: "ping", input: z.object({}) }) },
      }),
    });
    const spec = toStepSpec(connector.tools.ping.step());
    expect(spec.opencodeMcpJson).toEqual({
      svc: {
        type: "local",
        command: ["svc-mcp"],
        environment: { TOKEN: "{env:TOKEN}" },
        workerVars: [
          {
            name: "TOKEN",
            source: "secret",
            secretName: "SVC_TOKEN",
            applies: "agent",
          },
        ],
      },
    });
    expect(spec.toolCall).toMatchObject({ server: "svc", tool: "ping" });
  });
});

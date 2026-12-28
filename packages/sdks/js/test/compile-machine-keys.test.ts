import { describe, expect, test } from "bun:test";
import {
  Auth,
  datadogConnector,
  defineConnector,
  Http,
  machineKeyMethod,
  machineKeyUrls,
  MachineOverrideOptionError,
  Mcp,
  resolveMachineKey,
} from "../src/connectors";
import { compileConnector } from "../src/definitions/steps/compile-connectors";
import { openCodeMcpServerConfigSchema } from "../src/opencode-mcp";
import { ACME_BILLING_OPERATIONS } from "./fixtures/http-connector";

const billing = defineConnector({
  id: "acme-billing",
  label: "Acme Billing",
  description: "The Acme Billing API.",
  options: {
    region: {
      label: "Region",
      env: "ACME_BILLING_REGION",
      default: "eu",
      choices: { eu: "Europe", us: "United States" },
    },
    tier: {
      label: "Tier",
      default: "standard",
      choices: { standard: "Standard" },
    },
  },
  backend: Mcp.remote("https://mcp.{region}.acme-billing.test/mcp"),
  auth: {
    oauth: Auth.oauth(),
    token: Auth.apiKey({
      label: "Token",
      fields: { token: { label: "Token", env: "ACME_BILLING_TOKEN" } },
      headers: { Authorization: "Bearer {token}" },
    }),
    keys: Auth.apiKey({
      label: "Keys",
      fields: {
        apiKey: { label: "API key", env: "ACME_BILLING_API_KEY" },
        appKey: { label: "App key", env: "ACME_BILLING_APP_KEY" },
      },
      headers: { "X-Api-Key": "{apiKey}", "X-App-Key": "{appKey}" },
    }),
  },
});

const region = {
  env: "ACME_BILLING_REGION",
  default: "eu",
  choices: ["eu", "us"],
};

describe("compiling a connector's machine keys", () => {
  test("each apiKey method becomes a key, in auth order, with templates and names only", () => {
    const { server } = compileConnector("billing", billing);
    expect(server).toEqual({
      type: "remote",
      url: "https://mcp.eu.acme-billing.test/mcp",
      auth: { connection: "acme-billing" },
      machineKeys: [
        {
          method: "token",
          url: "https://mcp.{region}.acme-billing.test/mcp",
          headers: { Authorization: "Bearer {token}" },
          envNames: { token: "ACME_BILLING_TOKEN" },
          options: { region },
        },
        {
          method: "keys",
          url: "https://mcp.{region}.acme-billing.test/mcp",
          headers: { "X-Api-Key": "{apiKey}", "X-App-Key": "{appKey}" },
          envNames: {
            apiKey: "ACME_BILLING_API_KEY",
            appKey: "ACME_BILLING_APP_KEY",
          },
          options: { region },
        },
      ],
    });
    expect(openCodeMcpServerConfigSchema.safeParse(server).success).toBe(true);
  });

  test("an OAuth-only connector, or an http-api one, compiles no machine keys", () => {
    const oauthOnly = defineConnector({
      id: "vendor",
      label: "Vendor",
      description: "The vendor.",
      backend: Mcp.remote("https://mcp.vendor.test/mcp"),
      auth: { oauth: Auth.oauth() },
    });
    expect(compileConnector("vendor", oauthOnly).server).not.toHaveProperty(
      "machineKeys",
    );
    const http = defineConnector({
      id: "acme-http",
      label: "Acme",
      description: "The Acme API.",
      backend: Http.api({
        baseUrl: "https://api.acme.test",
        operations: ACME_BILLING_OPERATIONS,
      }),
      auth: {
        key: Auth.apiKey({
          label: "Key",
          fields: { key: { label: "Key", env: "ACME_KEY" } },
          headers: { "X-Key": "{key}" },
        }),
      },
    });
    expect(
      JSON.stringify(compileConnector("acme-http", http).server),
    ).not.toContain("machineKeys");
  });

  test("an authored entry can't carry machine keys without auth", () => {
    const parsed = openCodeMcpServerConfigSchema.safeParse({
      type: "remote",
      url: "https://mcp.vendor.test/mcp",
      machineKeys: [
        {
          method: "token",
          url: "https://mcp.vendor.test/mcp",
          headers: {},
          envNames: { token: "VENDOR_TOKEN" },
        },
      ],
    });
    expect(parsed.success).toBe(false);
  });

  test("Datadog's catalog row carries the same keys a machine override uses", () => {
    const { server } = compileConnector("datadog", datadogConnector);
    expect(
      server.type === "remote"
        ? server.machineKeys?.map((key) => key.method)
        : [],
    ).toEqual(["token", "keys"]);
  });
});

describe("resolving a compiled machine key", () => {
  const { server } = compileConnector("billing", billing);
  const keys = server.type === "remote" ? (server.machineKeys ?? []) : [];

  test("the first key whose every variable is set wins", () => {
    expect(
      machineKeyMethod(keys, {
        ACME_BILLING_API_KEY: "a",
        ACME_BILLING_APP_KEY: "b",
        ACME_BILLING_TOKEN: "t",
      })?.method,
    ).toBe("token");
    expect(
      machineKeyMethod(keys, { ACME_BILLING_API_KEY: "a" }),
    ).toBeUndefined();
    expect(machineKeyMethod(keys, { ACME_BILLING_TOKEN: " " })).toBeUndefined();
  });

  test("fills the URL and headers: option env, then connection choice, then default", () => {
    const [token] = keys;
    if (token === undefined) throw new Error("no token key");
    const env = { ACME_BILLING_TOKEN: "synthetic-token" };
    expect(resolveMachineKey("acme-billing", token, env)).toEqual({
      connectorId: "acme-billing",
      methodId: "token",
      envNames: ["ACME_BILLING_TOKEN"],
      url: "https://mcp.eu.acme-billing.test/mcp",
      headers: { Authorization: "Bearer synthetic-token" },
      choices: { region: { value: "eu", source: "default" } },
      secretValues: ["synthetic-token"],
    });
    expect(
      resolveMachineKey("acme-billing", token, env, { region: "us" }).url,
    ).toBe("https://mcp.us.acme-billing.test/mcp");
    expect(
      resolveMachineKey(
        "acme-billing",
        token,
        { ...env, ACME_BILLING_REGION: "us" },
        { region: "eu" },
      ).choices,
    ).toEqual({ region: { value: "us", source: "env" } });
    expect(() =>
      resolveMachineKey("acme-billing", token, {
        ...env,
        ACME_BILLING_REGION: "mars",
      }),
    ).toThrow(MachineOverrideOptionError);
  });

  test("lists every URL the key's template reaches", () => {
    const [token] = keys;
    if (token === undefined) throw new Error("no token key");
    expect(machineKeyUrls(token)).toEqual([
      "https://mcp.eu.acme-billing.test/mcp",
      "https://mcp.us.acme-billing.test/mcp",
    ]);
  });
});

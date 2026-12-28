import { describe, expect, test } from "bun:test";
import {
  Auth,
  Mcp,
  defineConnector,
  parseProjectConnectorDefinition,
  projectConnectorConfig,
  serializeProjectConnector,
} from "../src/connectors";
import { Env } from "../src/definitions/steps";

const keyMethod = Auth.apiKey({
  label: "API key",
  fields: { token: { label: "Token", env: "ACME_TOKEN" } },
  headers: { Authorization: "Bearer {token}" },
});
const oauthMethod = Auth.oauth({ scopes: ["read"] });

const acme = defineConnector({
  id: "acme",
  label: "Acme",
  description: "Acme incidents.",
  options: {
    region: {
      label: "Region",
      default: "us",
      choices: { us: "US", eu: "EU" },
    },
    tier: { label: "Tier", default: "pro", choices: { pro: "Pro" } },
  },
  backend: Mcp.remote("https://{region}.acme.example/mcp"),
  auth: {
    key: keyMethod,
    oauth: oauthMethod,
  },
  healthChecks: { ping: { tool: "ping" }, whoami: { tool: "whoami" } },
});

const asJson = (value: object): object =>
  JSON.parse(JSON.stringify(value)) as object;

describe("serializeProjectConnector", () => {
  test("lists records in authored order, each with its key", () => {
    const definition = serializeProjectConnector(acme);
    expect(definition.options).toEqual([
      {
        name: "region",
        label: "Region",
        default: "us",
        choices: [
          { value: "us", label: "US" },
          { value: "eu", label: "EU" },
        ],
      },
      {
        name: "tier",
        label: "Tier",
        default: "pro",
        choices: [{ value: "pro", label: "Pro" }],
      },
    ]);
    expect(definition.auth).toEqual([
      {
        id: "key",
        type: "apiKey",
        label: "API key",
        fields: [{ name: "token", label: "Token", env: "ACME_TOKEN" }],
        headers: { Authorization: "Bearer {token}" },
      },
      { id: "oauth", type: "oauth", scopes: ["read"] },
    ]);
    expect(definition.healthChecks).toEqual([
      { name: "ping", tool: "ping" },
      { name: "whoami", tool: "whoami" },
    ]);
  });

  test("projectConnectorConfig restores the authored records and order", () => {
    const config = projectConnectorConfig(serializeProjectConnector(acme));
    expect(config.options).toEqual(acme.options);
    expect(Object.keys(config.options)).toEqual(["region", "tier"]);
    expect(Object.keys(config.options["region"]?.choices ?? {})).toEqual([
      "us",
      "eu",
    ]);
    expect(config.auth).toEqual(acme.auth);
    expect(Object.keys(config.auth ?? {})).toEqual(["key", "oauth"]);
    expect(config.healthChecks).toEqual(acme.healthChecks);
  });

  test("a change of order alone changes the definition", () => {
    const reordered = defineConnector({
      id: "acme",
      label: "Acme",
      description: "Acme incidents.",
      options: acme.options,
      backend: Mcp.remote("https://{region}.acme.example/mcp"),
      auth: { oauth: oauthMethod, key: keyMethod },
      healthChecks: acme.healthChecks,
    });
    expect(serializeProjectConnector(reordered)).not.toEqual(
      serializeProjectConnector(acme),
    );
  });
});

describe("parseProjectConnectorDefinition", () => {
  test("accepts a serialized connector as JSON", () => {
    const result = parseProjectConnectorDefinition(
      asJson(serializeProjectConnector(acme)),
    );
    expect(result).toEqual({
      success: true,
      definition: serializeProjectConnector(acme),
    });
  });

  test("revives Env values in a local backend", () => {
    const local = defineConnector({
      id: "local-tool",
      label: "Local",
      description: "Local tool.",
      backend: Mcp.local(["tool-mcp"], {
        environment: { TEAM: Env.secret("TEAM") },
      }),
    });
    expect(
      parseProjectConnectorDefinition(asJson(serializeProjectConnector(local)))
        .success,
    ).toBe(true);
  });

  test("refuses a catalog connector's id", () => {
    const json = { ...serializeProjectConnector(acme), id: "linear" };
    expect(parseProjectConnectorDefinition(json)).toMatchObject({
      success: false,
      reserved: true,
    });
  });

  test("reports shape and config problems", () => {
    expect(parseProjectConnectorDefinition({ id: "x" })).toMatchObject({
      success: false,
      reserved: false,
    });
    const badDefault = {
      ...serializeProjectConnector(acme),
      options: [
        {
          name: "region",
          label: "Region",
          default: "ap",
          choices: [{ value: "us", label: "US" }],
        },
      ],
    };
    const result = parseProjectConnectorDefinition(badDefault);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.problems).toContain(
        'options.region: default "ap" is not a choice',
      );
    }
  });

  test("refuses a key listed twice", () => {
    const serialized = serializeProjectConnector(acme);
    const result = parseProjectConnectorDefinition({
      ...serialized,
      auth: [...(serialized.auth ?? []), serialized.auth?.[0]],
    });
    expect(result).toMatchObject({
      success: false,
      problems: ['auth: "key" is listed twice'],
    });
  });
});

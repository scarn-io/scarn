import { describe, expect, test } from "bun:test";
import {
  Auth,
  Mcp,
  defineConnector,
  serializeProjectConnector,
} from "@scarn/sdk/connectors";
import { Env } from "@scarn/sdk/steps";
import { parseProjectConnectorDefinition } from "@/connections/project-connector/application/parse-project-connector-definition";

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
  },
  backend: Mcp.remote("https://{region}.acme.example/mcp"),
  auth: {
    key: Auth.apiKey({
      label: "API key",
      fields: { token: { label: "Token", env: "ACME_TOKEN" } },
      headers: { Authorization: "Bearer {token}" },
    }),
    oauth: Auth.oauth({ scopes: ["read"] }),
  },
  healthChecks: { ping: { tool: "ping" } },
});

const asJson = (value: object): object =>
  JSON.parse(JSON.stringify(value)) as object;

describe("parseProjectConnectorDefinition", () => {
  test("refuses an invalid health check", () => {
    const serialized = serializeProjectConnector(acme);
    const result = parseProjectConnectorDefinition({
      ...serialized,
      healthChecks: [
        { name: "ping", tool: "ping", timeoutSeconds: 0 },
        { name: "who", tool: "who", mcp: "other" },
      ],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.problems).toEqual([
        expect.stringMatching(/^healthChecks\.ping\.timeoutSeconds: /),
        expect.stringMatching(/^healthChecks\.who: .*mcp/),
      ]);
    }
  });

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
      code: "CONNECTOR_ID_RESERVED",
    });
  });

  test("refuses a githubApp sign-in method, naming it", () => {
    const serialized = serializeProjectConnector(acme);
    const result = parseProjectConnectorDefinition({
      ...serialized,
      auth: [
        ...(serialized.auth ?? []),
        { id: "app", type: "githubApp", label: "GitHub App" },
      ],
    });
    expect(result).toMatchObject({
      success: false,
      code: "PROJECT_CONNECTOR_AUTH_UNSUPPORTED",
      problems: [expect.stringMatching(/^auth\.app: .*githubApp/)],
    });
  });

  test("refuses a githubApp method even when the rest doesn't parse", () => {
    expect(
      parseProjectConnectorDefinition({
        id: "x",
        auth: [{ id: "app", type: "githubApp" }],
      }),
    ).toMatchObject({
      success: false,
      code: "PROJECT_CONNECTOR_AUTH_UNSUPPORTED",
    });
  });

  test("reports shape and config problems", () => {
    expect(parseProjectConnectorDefinition({ id: "x" })).toMatchObject({
      success: false,
      code: "PROJECT_CONNECTOR_INVALID",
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

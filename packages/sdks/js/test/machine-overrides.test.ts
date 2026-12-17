import { describe, expect, test } from "bun:test";
import {
  datadogConnector,
  defineConnector,
  listConnectors,
  machineOverrideFor,
  machineOverrideNames,
  MachineOverrideOptionError,
} from "../src/connectors";
import { mcpToolCatalog } from "../src/definitions/steps";

describe("machineOverrideFor", () => {
  test("DD_API_KEY and DD_APPLICATION_KEY pick the keys method with its headers", () => {
    const override = machineOverrideFor(datadogConnector, {
      DD_API_KEY: "api",
      DD_APPLICATION_KEY: "app",
    });
    expect(override).toEqual({
      connectorId: "datadog",
      methodId: "keys",
      envNames: ["DD_API_KEY", "DD_APPLICATION_KEY"],
      url: "https://mcp.datadoghq.com/v1/mcp",
      headers: { "DD-API-KEY": "api", "DD-APPLICATION-KEY": "app" },
      choices: { site: { value: "datadoghq.com", source: "default" } },
      secretValues: ["api", "app"],
    });
  });

  test("the first complete method wins: DD_ACCESS_TOKEN picks token, listed before keys", () => {
    const override = machineOverrideFor(datadogConnector, {
      DD_ACCESS_TOKEN: "tok",
      DD_API_KEY: "api",
      DD_APPLICATION_KEY: "app",
    });
    expect(override?.methodId).toBe("token");
    expect(override?.headers).toEqual({ Authorization: "Bearer tok" });
    expect(override?.envNames).toEqual(["DD_ACCESS_TOKEN"]);
  });

  test("a partial method doesn't count", () => {
    expect(machineOverrideFor(datadogConnector, { DD_API_KEY: "api" })).toBe(
      undefined,
    );
    expect(
      machineOverrideFor(datadogConnector, {
        DD_API_KEY: "api",
        DD_APPLICATION_KEY: "  ",
      }),
    ).toBe(undefined);
  });

  test("an option reads its env first, then the connection's choice, then the default", () => {
    const env = { DD_ACCESS_TOKEN: "tok" };
    expect(
      machineOverrideFor(
        datadogConnector,
        { ...env, DD_SITE: "datadoghq.eu" },
        { site: "us5.datadoghq.com" },
      ),
    ).toMatchObject({
      url: "https://mcp.datadoghq.eu/v1/mcp",
      choices: { site: { value: "datadoghq.eu", source: "env" } },
      envNames: ["DD_ACCESS_TOKEN", "DD_SITE"],
    });
    expect(
      machineOverrideFor(datadogConnector, env, { site: "us5.datadoghq.com" }),
    ).toMatchObject({
      url: "https://mcp.us5.datadoghq.com/v1/mcp",
      choices: { site: { value: "us5.datadoghq.com", source: "connection" } },
      envNames: ["DD_ACCESS_TOKEN"],
    });
    expect(machineOverrideFor(datadogConnector, env)).toMatchObject({
      url: "https://mcp.datadoghq.com/v1/mcp",
      choices: { site: { value: "datadoghq.com", source: "default" } },
    });
  });

  test("an option env naming no choice throws", () => {
    expect(() =>
      machineOverrideFor(datadogConnector, {
        DD_ACCESS_TOKEN: "tok",
        DD_SITE: "example.com",
      }),
    ).toThrow(MachineOverrideOptionError);
  });

  test("option choices fill header templates too", () => {
    const connector = defineConnector({
      id: "acme",
      label: "Acme",
      description: "Acme.",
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
          label: "Key",
          fields: { key: { label: "Key", env: "ACME_KEY" } },
          headers: { "X-Acme": "{region}:{key}" },
        },
      },
      tools: mcpToolCatalog({ source: { server: "acme" }, tools: {} }),
    });
    expect(
      machineOverrideFor(connector, { ACME_KEY: "k" }, { region: "eu" }),
    ).toMatchObject({
      url: "https://eu.acme.test/mcp",
      headers: { "X-Acme": "eu:k" },
    });
  });
});

describe("machineOverrideNames", () => {
  test("names each connector's override, never values", () => {
    const names = machineOverrideNames(listConnectors(), {
      DD_API_KEY: "api",
      DD_APPLICATION_KEY: "app",
      DD_SITE: "datadoghq.eu",
      OTHER: "x",
    });
    expect(names).toEqual([
      {
        connectorId: "datadog",
        methodId: "keys",
        envNames: ["DD_API_KEY", "DD_APPLICATION_KEY", "DD_SITE"],
      },
    ]);
    expect(JSON.stringify(names)).not.toContain("\"api\"");
  });
});

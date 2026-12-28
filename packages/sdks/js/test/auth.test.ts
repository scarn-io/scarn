import { describe, expect, test } from "bun:test";
import {
  Auth,
  connectorConfigProblems,
  connectorSignsIn,
  defineConnector,
  Mcp,
} from "../src/connectors";
import { mcpToolCatalog } from "../src/definitions/steps";
import { compileConnector } from "../src/definitions/steps/compile-connectors";

const tools = mcpToolCatalog({ source: { server: "acme" }, tools: {} });

const token = { label: "Token", env: "ACME_TOKEN" };

describe("Auth.oauth", () => {
  test("returns a plain oauth method", () => {
    expect(Auth.oauth()).toEqual({ type: "oauth" });
    expect(
      Auth.oauth({
        scopes: ["read"],
        client: { id: "client-1", redirectUri: "https://acme.test/cb" },
      }),
    ).toEqual({
      type: "oauth",
      scopes: ["read"],
      client: { id: "client-1", redirectUri: "https://acme.test/cb" },
    });
  });

  test.each([
    ["an empty scope", { scopes: ["read", " "] }, "a scope must not be empty"],
    [
      "an empty client id",
      { client: { id: "" } },
      "client.id must not be empty",
    ],
  ])("throws on %s", (_, options, message) => {
    expect(() => Auth.oauth(options)).toThrow(message);
  });
});

describe("Auth.apiKey", () => {
  test("returns a plain apiKey method", () => {
    expect(
      Auth.apiKey({
        label: "API key",
        fields: { token },
        headers: { Authorization: "Bearer {token}" },
      }),
    ).toEqual({
      type: "apiKey",
      label: "API key",
      fields: { token },
      headers: { Authorization: "Bearer {token}" },
    });
  });

  test("leaves option templates to defineConnector", () => {
    expect(() =>
      Auth.apiKey({
        label: "Key",
        fields: { token },
        headers: { Authorization: "Bearer {token}", "X-Region": "{region}" },
      }),
    ).not.toThrow();
  });

  test.each([
    [
      "no fields",
      { label: "Key", fields: {}, headers: { X: "static" } },
      "needs at least one field",
    ],
    [
      "no headers",
      { label: "Key", fields: { token }, headers: {} },
      "needs at least one header",
    ],
    [
      "a field no header uses",
      {
        label: "Key",
        fields: { token, other: { label: "Other", env: "ACME_OTHER" } },
        headers: { Authorization: "Bearer {token}" },
      },
      "fields.other: no header uses it",
    ],
    [
      "an invalid env name",
      {
        label: "Key",
        fields: { token: { label: "Token", env: "1BAD" } },
        headers: { Authorization: "Bearer {token}" },
      },
      'env "1BAD" is not a valid variable name',
    ],
    [
      "a repeated env",
      {
        label: "Key",
        fields: { token, again: { label: "Again", env: "ACME_TOKEN" } },
        headers: { Authorization: "{token}:{again}" },
      },
      'env "ACME_TOKEN" is repeated',
    ],
    [
      "a field name that isn't a template key",
      {
        label: "Key",
        fields: { "my-token": token },
        headers: { Authorization: "Bearer {my-token}" },
      },
      "name must be letters, digits and underscores",
    ],
  ])("throws on %s", (_, options, message) => {
    expect(() => Auth.apiKey(options)).toThrow(`Auth.apiKey()`);
    expect(() => Auth.apiKey(options)).toThrow(message);
  });
});

describe("auth on defineConnector", () => {
  const remote = {
    id: "acme",
    label: "Acme",
    description: "Acme",
    backend: Mcp.remote("https://acme.test/mcp"),
    tools,
  } as const;

  test("accepts builder methods", () => {
    const connector = defineConnector({
      ...remote,
      auth: {
        oauth: Auth.oauth(),
        key: Auth.apiKey({
          label: "Key",
          fields: { token },
          headers: { Authorization: "Bearer {token}" },
        }),
      },
    });
    expect(Object.keys(connector.auth ?? {})).toEqual(["oauth", "key"]);
    expect(compileConnector("acme", connector).server).toMatchObject({
      auth: { connection: "acme" },
    });
  });

  test("a remote backend without auth has nothing to sign in to", () => {
    const connector = defineConnector(remote);
    expect(connector.auth).toBeUndefined();
    expect(connectorSignsIn(connector)).toBe(false);
    expect(compileConnector("acme", connector).server).not.toHaveProperty(
      "auth",
    );
  });

  test("a local backend without auth is valid", () => {
    expect(
      connectorConfigProblems({
        ...remote,
        backend: Mcp.local(["acme-mcp"]),
      }),
    ).toEqual([]);
  });

  test("a local backend refuses oauth", () => {
    expect(
      connectorConfigProblems({
        ...remote,
        backend: Mcp.local(["acme-mcp"]),
        auth: { oauth: Auth.oauth() },
      }),
    ).toEqual([
      "auth.oauth: an mcp-local backend can't use a connection; put its credentials in environment with Env.*",
    ]);
  });
});

import { describe, expect, test } from "bun:test";
import { importOpenApi, parseOpenApiText } from "../src/connectors";
import { importSpec, op, run, spec } from "./openapi-import-support";

/**
 * `importOpenApi` (ADR 0040, decisions 23 and 24): auth hints, the
 * dropped-items report and spec checks.
 */

describe("auth hints", () => {
  test("suggests headers and query templates, notes basic, keeps OAuth 2 flows", () => {
    const result = run(
      spec({
        paths: { "/a": { get: op({ operationId: "a" }) } },
        components: {
          securitySchemes: {
            oauth: {
              type: "oauth2",
              flows: {
                authorizationCode: {
                  authorizationUrl: "https://acme.example/auth",
                  tokenUrl: "https://acme.example/token",
                  scopes: { read: "Read" },
                },
              },
            },
            basic: { type: "http", scheme: "basic" },
            bearer: { type: "http", scheme: "bearer" },
            headerKey: { type: "apiKey", in: "header", name: "X-Acme-Key" },
            queryKey: { type: "apiKey", in: "query", name: "api_key" },
          },
        },
      }),
    );
    expect(result.authHints.map((hint) => [hint.scheme, hint.type])).toEqual([
      ["bearer", "bearer"],
      ["headerKey", "apiKey"],
      ["queryKey", "apiKey"],
      ["basic", "basic"],
      ["oauth", "oauth2"],
    ]);
    expect(result.authHints[0]?.headers).toEqual({
      Authorization: "Bearer {token}",
    });
    expect(result.authHints[1]?.headers).toEqual({ "X-Acme-Key": "{key}" });
    expect(result.authHints[2]?.query).toEqual({ api_key: "{key}" });
    expect(result.authHints[4]?.oauth2).toEqual({
      authorizationUrl: "https://acme.example/auth",
      tokenUrl: "https://acme.example/token",
      scopes: ["read"],
    });
    expect(result.authHints[4]?.description).not.toContain("phase 5");
  });

  test("maps only the authorizationCode flow of an oauth2 scheme", () => {
    const oauthHint = (flows: object) =>
      run(
        spec({
          paths: { "/a": { get: op({ operationId: "a" }) } },
          components: {
            securitySchemes: { oauth: { type: "oauth2", flows } },
          },
        }),
      ).authHints[0];
    const mixed = oauthHint({
      clientCredentials: {
        tokenUrl: "https://acme.example/cc-token",
        scopes: { admin: "Admin" },
      },
      authorizationCode: {
        authorizationUrl: "https://acme.example/auth",
        tokenUrl: "https://acme.example/token",
        refreshUrl: "https://acme.example/refresh",
        scopes: { read: "Read", write: "Write" },
      },
    });
    expect(mixed?.oauth2).toEqual({
      authorizationUrl: "https://acme.example/auth",
      tokenUrl: "https://acme.example/token",
      refreshUrl: "https://acme.example/refresh",
      scopes: ["read", "write"],
    });
    const implicit = oauthHint({
      implicit: {
        authorizationUrl: "https://acme.example/auth",
        scopes: { read: "Read" },
      },
    });
    expect(implicit?.oauth2).toEqual({ scopes: ["read"] });
    expect(implicit?.description).toContain("isn't supported");
  });
});

describe("dropped items", () => {
  test("reports cookies, auth headers, callbacks, non-JSON bodies and unsupported methods", () => {
    const result = run(
      spec({
        paths: {
          "/a": {
            post: op({
              operationId: "upload",
              parameters: [
                { name: "session", in: "cookie" },
                { name: "X-Api-Key", in: "header" },
                {
                  name: "X-Request-Id",
                  in: "header",
                  required: true,
                  schema: { type: "string" },
                },
              ],
              requestBody: {
                content: { "multipart/form-data": { schema: {} } },
              },
              callbacks: { onDone: {} },
            }),
            put: op({
              operationId: "replace",
              requestBody: {
                required: true,
                content: { "application/xml": {} },
              },
            }),
            patch: op({
              operationId: "patch",
              requestBody: {
                content: {
                  "application/merge-patch+json": {
                    schema: { type: "object" },
                  },
                },
              },
            }),
            head: op({ operationId: "probe" }),
          },
        },
      }),
    );
    expect(result.operations.map((operation) => operation.name)).toEqual([
      "upload",
      "patch",
    ]);
    expect(result.operations[0]?.params).toEqual({
      header: { "X-Request-Id": { type: "string" } },
      required: ["X-Request-Id"],
    });
    expect(result.operations[1]?.body).toEqual({
      contentType: "application/json",
      schema: { type: "object" },
      required: false,
    });
    expect(result.dropped.map((item) => `${item.kind} ${item.at}`)).toEqual([
      "operation HEAD /a",
      "callback POST /a callbacks.onDone",
      "request_body POST /a requestBody",
      "parameter POST /a cookie.session",
      "parameter POST /a header.X-Api-Key",
      "operation PUT /a",
    ]);
  });
});

describe("spec checks", () => {
  test("refuses Swagger 2.0 with a conversion hint, and other versions", () => {
    expect(importSpec({ swagger: "2.0", paths: {} })).toMatchObject({
      ok: false,
      code: "swagger_2",
    });
    expect(importSpec({ openapi: "4.0.0" })).toMatchObject({
      ok: false,
      code: "invalid_spec",
    });
    expect(importOpenApi("nope")).toMatchObject({
      ok: false,
      code: "invalid_spec",
    });
  });

  test("parseOpenApiText reads JSON, and YAML through the parser it is given", () => {
    expect(parseOpenApiText('{"openapi":"3.0.0"}')).toEqual({
      openapi: "3.0.0",
    });
    expect(parseOpenApiText("openapi: 3.0.0", () => ({ yaml: true }))).toEqual({
      yaml: true,
    });
    expect(() => parseOpenApiText("openapi: 3.0.0")).toThrow("YAML");
  });
});

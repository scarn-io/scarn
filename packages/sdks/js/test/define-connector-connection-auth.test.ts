import { describe, expect, test } from "bun:test";
import {
  Auth,
  connectorConfigProblems,
  Http,
  Mcp,
  type ConnectorAuth,
  type ConnectorBackend,
} from "../src/connectors";
import { Env } from "../src/definitions/steps";
import { ACME_BILLING_OPERATIONS } from "./fixtures/http-connector";

const matching = (pattern: RegExp): string =>
  expect.stringMatching(pattern) as string;

const NOTION_URL = "https://mcp.notion.com/mcp";

const oauth = { oauth: Auth.oauth() };
const apiKey = {
  token: Auth.apiKey({
    label: "Token",
    fields: { token: { label: "Token", env: "SVC_TOKEN" } },
    headers: { Authorization: "Bearer {token}" },
  }),
};

const problems = (backend: ConnectorBackend, auth?: ConnectorAuth) =>
  connectorConfigProblems({
    id: "notion",
    label: "Notion",
    description: "Notion.",
    backend,
    ...(auth === undefined ? {} : { auth }),
  });

describe("defineConnector — which sign-in methods each backend allows", () => {
  test("mcp-remote allows oauth, apiKey and no auth", () => {
    for (const auth of [oauth, apiKey, undefined]) {
      expect(problems(Mcp.remote(NOTION_URL), auth)).toEqual([]);
    }
  });

  test("mcp-local allows no auth only", () => {
    const local = Mcp.local(["npx", "mcp-remote", NOTION_URL]);
    expect(problems(local)).toEqual([]);
    expect(problems(local, oauth)).toEqual([
      "auth.oauth: an mcp-local backend can't use a connection; put its credentials in environment with Env.*",
    ]);
    expect(problems(local, apiKey)).toEqual([
      "auth.token: an mcp-local backend can't use a connection; put its credentials in environment with Env.*",
    ]);
  });

  test("mcp-ref allows oauth and no auth, not apiKey", () => {
    expect(problems(Mcp.ref("notion"))).toEqual([]);
    expect(problems(Mcp.ref("notion"), oauth)).toEqual([]);
    expect(problems(Mcp.ref("notion"), apiKey)).toEqual([
      "auth.token: an mcp-ref backend can't use apiKey; the repo's MCP config holds its headers",
    ]);
  });

  test("http-api allows apiKey and no auth; oauth waits for a later phase", () => {
    const http = Http.api({
      baseUrl: "https://api.notion.test/v1",
      operations: ACME_BILLING_OPERATIONS,
    });
    expect(problems(http)).toEqual([]);
    expect(problems(http, apiKey)).toEqual([]);
    expect(problems(http, oauth)).toEqual([
      "auth.oauth: an http server signs in with apiKey only for now",
    ]);
  });
});

describe("defineConnector — auth and worker-built credentials", () => {
  test("a remote backend with auth takes no headers, Env or literal", () => {
    const headers =
      "backend.headers: must be absent when auth is set; the connection authenticates the server";
    const secret = Mcp.remote(NOTION_URL, {
      headers: { Authorization: Env.template`Bearer ${Env.secret("T")}` },
    });
    const literal = Mcp.remote(NOTION_URL, {
      headers: { "Notion-Version": "2022-06-28" },
    });
    expect(problems(secret)).toEqual([]);
    expect(problems(literal)).toEqual([]);
    expect(problems(secret, oauth)).toEqual([headers]);
    expect(problems(literal, oauth)).toEqual([headers]);
  });

  test("a remote backend with auth needs a URL usable as a connection's resource", () => {
    for (const url of [
      `${NOTION_URL}?x=1`,
      `${NOTION_URL}#x`,
      "https://user:pw@mcp.notion.com/mcp",
    ]) {
      expect(problems({ type: "mcp-remote", url }, oauth)).toEqual([
        matching(/^backend\.url: .* must be an absolute http\(s\) URL/),
      ]);
    }
  });

  test("auth must list at least one method, or be left out", () => {
    expect(problems(Mcp.remote(NOTION_URL), {})).toEqual([
      "auth must list at least one method, or be left out",
    ]);
  });
});

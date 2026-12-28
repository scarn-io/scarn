import { describe, expect, test } from "bun:test";
import {
  connectorCatalog,
  connectorConfigProblems,
  defineConnector,
  Mcp,
  type ConnectorBackend,
} from "../src/connectors";
import { Env, mcpToolCatalog } from "../src/definitions/steps";

const matching = (pattern: RegExp): string =>
  expect.stringMatching(pattern) as string;

const tools = mcpToolCatalog({ source: { server: "svc" }, tools: {} });

const connector = (backend: ConnectorBackend) => ({
  id: "svc",
  label: "Service",
  description: "A service.",
  backend,
});

const problems = (backend: ConnectorBackend) =>
  connectorConfigProblems(connector(backend));

describe("defineConnector — backend", () => {
  test("accepts each backend kind, with or without a tool catalog", () => {
    const local = defineConnector({
      ...connector(
        Mcp.local(["svc"], { environment: { DB: Env.secret("DB_URL") } }),
      ),
      tools,
    });
    expect(local.backend).toEqual({
      type: "mcp-local",
      command: ["svc"],
      environment: { DB: Env.secret("DB_URL") },
    });
    expect(connectorCatalog(local)).toBe(tools);
    expect(
      defineConnector(connector(Mcp.remote("https://mcp.svc.test/mcp")))
        .backend,
    ).toEqual({ type: "mcp-remote", url: "https://mcp.svc.test/mcp" });
    expect(defineConnector(connector(Mcp.ref("svc"))).backend.type).toBe(
      "mcp-ref",
    );
  });

  test("freezes a copy of the backend whose Env values are still Env values", () => {
    const db = Env.secret("DB_URL");
    const environment = { DB: db };
    const defined = defineConnector(
      connector(Mcp.local(["svc"], { environment })),
    );
    expect(Object.isFrozen(defined.backend)).toBe(true);
    expect(Object.isFrozen(environment)).toBe(false);
    expect(
      connectorConfigProblems({
        ...connector(defined.backend),
      }),
    ).toEqual([]);
  });

  test("refuses the removed server field", () => {
    expect(() =>
      defineConnector({
        ...connector(Mcp.remote("https://mcp.svc.test/mcp")),
        ...({
          server: { type: "remote", url: "https://mcp.svc.test/mcp" },
        } as object),
        tools,
      }),
    ).toThrow(/server is not supported; write backend/);
  });

  test("refuses invalid OpenCode fields, naming where", () => {
    expect(problems({ type: "mcp-local", command: [] })).toEqual([
      matching(/^backend\.command: /),
    ]);
    expect(
      problems({
        type: "mcp-remote",
        url: "https://mcp.svc.test/mcp",
        ...({ command: ["x"] } as object),
      }),
    ).toEqual([matching(/^backend: .*command/)]);
    expect(problems({ type: "remote" } as unknown as ConnectorBackend)).toEqual(
      [matching(/^backend\.type must be one of/)],
    );
  });

  test("checks a remote URL's templates and shape", () => {
    expect(problems(Mcp.remote("https://{region}.svc.test/mcp"))).toContain(
      "backend.url: {region} is not an option",
    );
    expect(problems(Mcp.remote("https://mcp.svc.test/mcp?x=1"))).toEqual([
      matching(/^backend\.url: .* must be an absolute http\(s\) URL/),
    ]);
  });

  test("refuses a raw placeholder anywhere in the backend, naming the Env fixes", () => {
    const fix = /Env\.secret\("NAME"\).*Env\.inherit\(\{ from: "NAME" \}\)/;
    expect(
      problems({
        type: "mcp-local",
        command: ["svc"],
        environment: { DB: "{env:DB_URL}" },
      }),
    ).toEqual([matching(fix)]);
    expect(
      problems({
        type: "mcp-local",
        command: ["svc", "--token={env:T}"],
      }),
    ).toEqual([matching(/^backend\.command\.1: raw/)]);
    expect(
      problems({
        type: "mcp-remote",
        url: "https://mcp.svc.test/mcp",
        headers: { Authorization: "Bearer {env:TOKEN}" },
      }),
    ).toEqual([matching(/^backend\.headers\.Authorization: raw/)]);
  });

  test("refuses a variable name that is invalid or reserved for Scarn", () => {
    expect(
      problems({
        type: "mcp-local",
        command: ["svc"],
        environment: { SCARN_TOKEN: Env.inherit({ from: "X" }) },
      }),
    ).toEqual([
      'backend.environment.SCARN_TOKEN: "SCARN_TOKEN" is reserved for Scarn',
    ]);
    expect(
      problems({
        type: "mcp-local",
        command: ["svc"],
        environment: { db: Env.secret("db-url") },
      }),
    ).toEqual([
      matching(/^backend\.environment\.db: "db" must be a variable name/),
      matching(/^backend\.environment\.db: Env\.secret: "db-url"/),
    ]);
  });

  test("a builder throws the same problems as defineConnector", () => {
    expect(() =>
      Mcp.local(["svc"], { environment: { DB: "{env:DB_URL}" } }),
    ).toThrow(/^Mcp\.local\(\)\.environment\.DB: raw/);
  });
});

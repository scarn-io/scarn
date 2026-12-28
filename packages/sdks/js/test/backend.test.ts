import { describe, expect, test } from "bun:test";
import {
  connectorBackendEnvRefs,
  connectorBackendProblems,
  Http,
  Mcp,
  type ConnectorBackend,
} from "../src/connectors";
import { Env } from "../src/definitions/steps";
import { ACME_BILLING_OPERATIONS } from "./fixtures/http-connector";

describe("Mcp.remote", () => {
  test("returns a plain mcp-remote backend", () => {
    expect(Mcp.remote("https://mcp.acme.test/mcp")).toEqual({
      type: "mcp-remote",
      url: "https://mcp.acme.test/mcp",
    });
    expect(
      Mcp.remote("https://mcp.acme.test/mcp", {
        headers: { "X-Client": "scarn" },
        timeout: { startup: 5 },
        protocol: "auto",
        codemode: true,
      }),
    ).toEqual({
      type: "mcp-remote",
      url: "https://mcp.acme.test/mcp",
      headers: { "X-Client": "scarn" },
      timeout: { startup: 5 },
      protocol: "auto",
      codemode: true,
    });
  });

  test("throws on an invalid OpenCode field", () => {
    expect(() =>
      Mcp.remote("https://mcp.acme.test/mcp", {
        timeout: { startup: -1 },
      }),
    ).toThrow(/Mcp.remote\(\)\.timeout\.startup/);
    expect(() =>
      Mcp.remote("https://mcp.acme.test/mcp", {
        ...({ oauth: false } as object),
      }),
    ).toThrow(/Mcp.remote\(\)/);
  });
});

describe("Mcp.local", () => {
  test("returns a plain mcp-local backend", () => {
    const url = Env.secret("DB_URL");
    expect(
      Mcp.local(["uvx", "postgres-mcp"], {
        environment: { DATABASE_URI: url, PGAPPNAME: "scarn" },
        cwd: "tools",
      }),
    ).toEqual({
      type: "mcp-local",
      command: ["uvx", "postgres-mcp"],
      environment: { DATABASE_URI: url, PGAPPNAME: "scarn" },
      cwd: "tools",
    });
  });

  test("throws on an empty command", () => {
    expect(() => Mcp.local([])).toThrow(/Mcp.local\(\)\.command/);
  });
});

describe("Mcp.ref", () => {
  test("returns a plain mcp-ref backend", () => {
    expect(Mcp.ref("storybook")).toEqual({
      type: "mcp-ref",
      name: "storybook",
    });
    expect(Mcp.ref("storybook", { disabled: true })).toEqual({
      type: "mcp-ref",
      name: "storybook",
      disabled: true,
    });
  });

  test("throws on an empty name, environment or headers", () => {
    expect(() => Mcp.ref(" ")).toThrow(
      /Mcp.ref\(\)\.name must be a non-empty string/,
    );
    expect(() =>
      Mcp.ref("storybook", {
        ...({ headers: { A: "b" } } as object),
      }),
    ).toThrow(/a ref takes no headers/);
    expect(() =>
      Mcp.ref("storybook", {
        ...({ environment: { A: "b" } } as object),
      }),
    ).toThrow(/a ref takes no environment/);
  });
});

describe("Http.api", () => {
  test("returns a plain http-api backend", () => {
    const operations = ACME_BILLING_OPERATIONS;
    expect(Http.api({ baseUrl: "https://api.acme.test", operations })).toEqual({
      type: "http-api",
      baseUrl: "https://api.acme.test",
      operations,
    });
  });

  test("throws on an invalid operation", () => {
    expect(() =>
      Http.api({
        baseUrl: "https://api.acme.test",
        operations: ACME_BILLING_OPERATIONS.map((operation) => ({
          ...operation,
          name: "ListInvoices",
        })),
      }),
    ).toThrow(/Http.api\(\)\.operations/);
  });
});

describe("connectorBackendProblems", () => {
  test("refuses an unknown type", () => {
    expect(
      connectorBackendProblems({
        type: "remote",
      } as unknown as ConnectorBackend),
    ).toEqual([
      'backend.type must be one of "mcp-remote", "mcp-local", "mcp-ref", "http-api"',
    ]);
  });

  test("accepts the backends written out by hand", () => {
    expect(
      connectorBackendProblems({
        type: "mcp-local",
        command: ["svc"],
        environment: { REGION: Env.inherit() },
      }),
    ).toEqual([]);
  });
});

describe("connectorBackendEnvRefs", () => {
  test("lists every inline Env value with its position and key", () => {
    const user = Env.inherit({ from: "VENDOR_USER" });
    const pass = Env.secret("VENDOR_PASS");
    const region = Env.inherit({ from: "VENDOR_REGION" });
    expect(
      connectorBackendEnvRefs(
        Mcp.remote("https://mcp.vendor.test/mcp", {
          headers: {
            Authorization: Env.basic(user, pass),
            "X-Region": Env.template`eu-${region}`,
            "X-Client": "scarn",
          },
        }),
      ),
    ).toEqual([
      { position: "headers", key: "Authorization", ref: user },
      { position: "headers", key: "Authorization", ref: pass },
      { position: "headers", key: "X-Region", ref: region },
    ]);
    const db = Env.secret("DB_URL");
    expect(
      connectorBackendEnvRefs(
        Mcp.local(["svc"], { environment: { DATABASE_URI: db, A: "b" } }),
      ),
    ).toEqual([{ position: "environment", key: "DATABASE_URI", ref: db }]);
    expect(connectorBackendEnvRefs(Mcp.ref("storybook"))).toEqual([]);
  });
});

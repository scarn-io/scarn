import { describe, expect, test } from "bun:test";
import {
  connectorConfigProblems,
  defineConnector,
  type ConnectorBackend,
} from "../src/connectors";
import { Env } from "../src/definitions/steps";

const matching = (pattern: RegExp): string =>
  expect.stringMatching(pattern) as string;

const problems = (backend: ConnectorBackend) =>
  connectorConfigProblems({
    id: "svc",
    label: "Service",
    description: "A service.",
    backend,
  });

const local = (
  environment: Extract<ConnectorBackend, { type: "mcp-local" }>["environment"],
): ConnectorBackend => ({ type: "mcp-local", command: ["svc"], environment });

const remote = (
  headers: Extract<ConnectorBackend, { type: "mcp-remote" }>["headers"],
): ConnectorBackend => ({
  type: "mcp-remote",
  url: "https://mcp.svc.test/mcp",
  headers,
});

describe("defineConnector — inline Env values", () => {
  test("environment takes literals, Env.value, Env.inherit and Env.secret", () => {
    expect(
      problems(
        local({
          PGAPPNAME: "scarn",
          REGION: Env.value({ value: "eu" }),
          HOME_DIR: Env.inherit(),
          OTHER: Env.inherit({ from: "HOST_OTHER", optional: true }),
          DATABASE_URI: Env.secret("DB_URL"),
        }),
      ),
    ).toEqual([]);
  });

  test("environment refuses Env.template and Env.basic", () => {
    expect(
      problems(
        local({
          AUTH: Env.template`Bearer ${Env.secret("T")}` as never,
          CREDS: Env.basic(Env.secret("U"), Env.secret("P")) as never,
        }),
      ),
    ).toEqual([
      matching(
        /^backend\.environment\.AUTH: Env\.template is only for headers/,
      ),
      matching(/^backend\.environment\.CREDS: Env\.basic is only for headers/),
    ]);
  });

  test("environment refuses a value that isn't a string or an Env value", () => {
    expect(problems(local({ PORT: 5432 as never }))).toEqual([
      "backend.environment.PORT: must be a string or an Env.* value",
    ]);
  });

  test("headers take literals, Env values, Env.template and Env.basic", () => {
    expect(
      problems(
        remote({
          "X-Client": "scarn",
          "X-Token": Env.secret("VENDOR_TOKEN"),
          "X-Region": Env.template`eu-${Env.inherit({ from: "VENDOR_REGION" })}`,
          Authorization: Env.basic(
            Env.inherit({ from: "VENDOR_USER" }),
            Env.secret("VENDOR_PASS"),
          ),
        }),
      ),
    ).toEqual([]);
  });

  test("a header's Env.inherit must name its variable with from", () => {
    expect(problems(remote({ "X-Region": Env.inherit() }))).toEqual([
      "backend.headers.X-Region: a header's Env.inherit must name its variable with from",
    ]);
    expect(
      problems(remote({ "X-Region": Env.template`eu-${Env.inherit()}` })),
    ).toEqual([
      "backend.headers.X-Region: a header's Env.inherit must name its variable with from",
    ]);
  });

  test("a static literal on a secret-looking name is refused unless unsafeAllowStatic", () => {
    expect(problems(local({ API_TOKEN: "abc" }))).toEqual([
      matching(
        /^backend\.environment\.API_TOKEN: a static value on a secret-looking name/,
      ),
    ]);
    expect(problems(local({ API_TOKEN: Env.value({ value: "abc" }) }))).toEqual(
      [matching(/secret-looking name/)],
    );
    expect(
      problems(
        local({
          API_TOKEN: Env.value({ value: "abc", unsafeAllowStatic: true }),
        }),
      ),
    ).toEqual([]);
    expect(problems(remote({ Authorization: "Bearer abc" }))).toEqual([
      matching(
        /^backend\.headers\.Authorization: a static value on a secret-looking name/,
      ),
    ]);
  });

  test("a secret Env.value is refused", () => {
    expect(
      problems(local({ REGION: Env.value({ value: "eu", secret: true }) })),
    ).toEqual([
      matching(/Env\.value with secret would be stored in plaintext/),
    ]);
  });

  test("{{input}} tokens are refused", () => {
    expect(problems(local({ REGION: "{{input.region}}" }))).toEqual([
      "backend.environment.REGION: a connector isn't tied to a step's input; {{input.…}} is refused",
    ]);
    expect(
      problems(
        remote({ "X-Region": Env.template`{{input.r}}-${Env.secret("T")}` }),
      ),
    ).toEqual([matching(/\{\{input\.…\}\} is refused/)]);
  });

  test("applies is refused", () => {
    expect(
      problems(local({ REGION: Env.inherit({ applies: "setup" }) })),
    ).toEqual([
      "backend.environment.REGION: applies is refused; a connector's values only go to its server",
    ]);
    expect(
      problems(remote({ "X-Token": Env.secret("T", { applies: "both" }) })),
    ).toEqual([matching(/applies is refused/)]);
  });

  test("Env values revived from JSON pass the same checks", () => {
    const backend = JSON.parse(
      JSON.stringify(
        remote({
          Authorization: Env.basic(
            Env.inherit({ from: "VENDOR_USER" }),
            Env.secret("VENDOR_PASS"),
          ),
        }),
      ),
    ) as ConnectorBackend;
    expect(problems(backend)).toEqual([]);
  });
});

describe("defineConnector — healthChecks", () => {
  test("stores the checks on the connector", () => {
    const connector = defineConnector({
      id: "postgres",
      label: "Postgres",
      description: "A database.",
      backend: local({ DATABASE_URI: Env.secret("DB_URL") }),
      healthChecks: { listSchemas: { tool: "list_schemas" } },
    });
    expect(connector.healthChecks).toEqual({
      listSchemas: { tool: "list_schemas" },
    });
    expect(Object.isFrozen(connector.healthChecks)).toBe(true);
  });

  test("refuses an invalid check or name", () => {
    const check = (
      healthChecks: Record<string, { tool: string; timeoutSeconds?: number }>,
    ) =>
      connectorConfigProblems({
        id: "postgres",
        label: "Postgres",
        description: "A database.",
        backend: local({}),
        healthChecks,
      });
    expect(check({ "bad.name": { tool: "list" } })).toEqual([
      'healthChecks.bad.name: name must be non-empty and contain no "."',
    ]);
    expect(check({ list: { tool: "list", timeoutSeconds: 0 } })).toEqual([
      matching(/^healthChecks\.list: timeoutSeconds/),
    ]);
  });

  test("refuses checks on an http-api backend", () => {
    expect(
      connectorConfigProblems({
        id: "svc",
        label: "Service",
        description: "A service.",
        backend: {
          type: "http-api",
          baseUrl: "https://api.svc.test",
          operations: [],
        },
        healthChecks: { list: { tool: "list" } },
      }),
    ).toContain("healthChecks need an MCP backend");
  });
});

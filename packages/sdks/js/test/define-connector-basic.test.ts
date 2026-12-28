import { describe, expect, test } from "bun:test";
import {
  connectorBackendEnvRefs,
  connectorConfigProblems,
  defineConnector,
  Mcp,
  type ConnectorBackend,
} from "../src/connectors";
import { Env } from "../src/definitions/steps";

const matching = (pattern: RegExp): string =>
  expect.stringMatching(pattern) as string;

const JIRA_URL = "https://mcp.atlassian.com/v1/mcp";

const problems = (backend: ConnectorBackend) =>
  connectorConfigProblems({
    id: "jira",
    label: "Jira",
    description: "Jira.",
    backend,
  });

describe("Env.basic in a connector", () => {
  test("is accepted in a remote backend's headers, reading both values", () => {
    const email = Env.inherit({ from: "JIRA_EMAIL" });
    const token = Env.secret("JIRA_API_TOKEN");
    const jira = defineConnector({
      id: "jira",
      label: "Jira",
      description: "Jira.",
      backend: Mcp.remote(JIRA_URL, {
        headers: { Authorization: Env.basic(email, token) },
      }),
    });
    expect(connectorBackendEnvRefs(jira.backend)).toEqual([
      { position: "headers", key: "Authorization", ref: email },
      { position: "headers", key: "Authorization", ref: token },
    ]);
  });

  test("a raw {basic:A:B} string is refused, naming Env.basic", () => {
    expect(
      problems({
        type: "mcp-remote",
        url: JIRA_URL,
        headers: { Authorization: "Basic {basic:JIRA_EMAIL:JIRA_API_TOKEN}" },
      }),
    ).toEqual([
      matching(
        /^backend\.headers\.Authorization: raw \{env:NAME\} and \{basic:A:B\} strings are refused.*Env\.basic\(user, pass\)/,
      ),
    ]);
  });

  test("is refused outside a remote backend's headers", () => {
    expect(
      problems({
        type: "mcp-local",
        command: ["jira-mcp"],
        environment: {
          CREDS: Env.basic(Env.secret("U"), Env.secret("P")) as never,
        },
      }),
    ).toEqual([matching(/Env\.basic is only for headers/)]);
    expect(
      problems({
        type: "mcp-local",
        command: ["jira-mcp"],
        environment: { CREDS: "{basic:U:P}" },
      }),
    ).toEqual([matching(/raw \{env:NAME\} and \{basic:A:B\}/)]);
  });

  test("a header Env.inherit inside it must name its variable with from", () => {
    expect(
      problems(
        Mcp.remote(JIRA_URL, {
          headers: {
            Authorization: Env.basic(
              Env.inherit({ from: "U" }),
              Env.secret("P"),
            ),
          },
        }),
      ),
    ).toEqual([]);
    expect(
      problems({
        type: "mcp-remote",
        url: JIRA_URL,
        headers: {
          Authorization: Env.basic(Env.inherit(), Env.secret("P")),
        },
      }),
    ).toEqual([
      "backend.headers.Authorization: a header's Env.inherit must name its variable with from",
    ]);
  });
});

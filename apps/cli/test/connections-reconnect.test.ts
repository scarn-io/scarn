import { describe, expect, test } from "bun:test";
import type {
  ConnectionsApi,
  ConnectorDefinitionChange,
  ManagedConnection,
} from "../src/lib/connections-api";
import { resolveReconnectTarget } from "../src/lib/connections-reconnect";
import { connector } from "./connections-project-connector-fixtures";
import {
  fakeApi,
  PROJECT_ID,
  rejectionOf,
} from "./connections-loopback-support";
import { createReporterRecorder, reportedMessages } from "./utils";

/**
 * `scarn connections reconnect <name>` by connection name or project
 * connector id, showing what a changed definition changes (never a secret)
 * before signing in again or pointing a key connection at `set-key`.
 */

describe("reconnect after a definition change", () => {
  const CONNECTION_ID = "0198f2c4-0000-7000-8000-000000000002";

  const setup = (
    change: ConnectorDefinitionChange,
    connection: Partial<ManagedConnection> = {},
  ) => {
    const { api } = fakeApi();
    const recorder = createReporterRecorder();
    const managed = {
      id: CONNECTION_ID,
      name: "acme",
      state: "reconnect_required",
      reasonCode: "connector_definition_changed",
      suppliedClient: null,
      key: null,
      ...connection,
    } as unknown as ManagedConnection;
    const fake: ConnectionsApi = {
      ...api,
      list: () => Promise.resolve([managed]),
      listConnectors: () =>
        Promise.resolve([
          connector({
            connection: {
              id: CONNECTION_ID,
              name: "acme",
              state: "reconnect_required",
              reasonCode: "connector_definition_changed",
              method: change.method,
              optionChoices: {},
              fields: null,
            },
          }),
        ]),
      definitionChange: () => Promise.resolve(change),
    };
    return {
      recorder,
      resolve: (name = "acme") =>
        resolveReconnectTarget({
          api: fake,
          projectId: PROJECT_ID,
          name,
          reporter: recorder.reporter,
        }),
    };
  };

  const copy = (
    overrides: Partial<ConnectorDefinitionChange["before"]>,
  ): ConnectorDefinitionChange["before"] => ({
    url: "https://mcp.acme.test/mcp",
    headers: null,
    fields: null,
    scopes: null,
    client: null,
    ...overrides,
  });

  test("an OAuth connection shows the diff, then signs in again", async () => {
    const { recorder, resolve } = setup({
      connectionId: CONNECTION_ID,
      connectorId: "acme",
      orphaned: false,
      signIn: "oauth",
      method: "oauth",
      changed: true,
      before: copy({ scopes: ["read"] }),
      after: copy({
        url: "https://mcp.acme.test/v2",
        scopes: ["read", "write"],
      }),
      afterProblem: null,
    });

    const target = await resolve();

    expect(target).toEqual({
      kind: "reconnect",
      connectionId: CONNECTION_ID,
      suppliedRedirectUri: null,
    });
    expect(reportedMessages(recorder.calls).join("\n")).toBe(
      [
        "acme's definition changed since its connection was approved.",
        "Approved → now:",
        "  URL: https://mcp.acme.test/mcp → https://mcp.acme.test/v2",
        "  Scopes: read → read, write",
      ].join("\n"),
    );
  });

  test("a key connection shows the diff and the set-key command, without secrets", async () => {
    const { recorder, resolve } = setup(
      {
        connectionId: CONNECTION_ID,
        connectorId: "acme",
        orphaned: false,
        signIn: "key",
        method: "token",
        changed: true,
        before: copy({
          headers: { Authorization: "Bearer {token}" },
          fields: ["token"],
        }),
        after: copy({
          headers: { "X-Api-Key": "{token}" },
          fields: ["token"],
        }),
        afterProblem: null,
      },
      {
        key: {
          method: "token",
          fields: { token: { project: "ACME_TOKEN" } },
          headers: null,
        },
      },
    );

    const target = await resolve();

    expect(target).toBeNull();
    const shown = reportedMessages(recorder.calls).join("\n");
    expect(shown).toContain("  Header Authorization: Bearer {token} → (none)");
    expect(shown).toContain("  Header X-Api-Key: (none) → {token}");
    expect(shown).toContain(
      "scarn connections set-key acme --method token --field token=ACME_TOKEN",
    );
  });

  test("an orphaned connector is shown but not signed in again", async () => {
    const { recorder, resolve } = setup({
      connectionId: CONNECTION_ID,
      connectorId: "acme",
      orphaned: true,
      signIn: "oauth",
      method: "oauth",
      changed: true,
      before: copy({}),
      after: copy({ url: "https://mcp.acme.test/v2" }),
      afterProblem: null,
    });

    expect(await resolve()).toBeNull();
    expect(reportedMessages(recorder.calls).join("\n")).toContain(
      "acme is no longer in this project's code",
    );
  });

  test("a connection that's fine reconnects without reading the diff", async () => {
    const { recorder, resolve } = setup({} as ConnectorDefinitionChange, {
      state: "ready",
      reasonCode: null,
    });

    expect(await resolve()).toMatchObject({ kind: "reconnect" });
    expect(recorder.calls).toEqual([]);
  });

  test("an unknown name says so", async () => {
    const { resolve } = setup({} as ConnectorDefinitionChange);

    const error = await rejectionOf(resolve("nope"));

    expect(error.message).toContain(`no connection named "nope"`);
  });
});

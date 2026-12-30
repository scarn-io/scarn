import { describe, expect, test } from "bun:test";
import {
  buildAllServices,
  buildConnectedRows,
  FLAG_LABELS,
  SOURCE_LABELS,
  type ConnectionsInput,
} from "./connections-model";
import {
  connector,
  fixtureId,
  input,
  managedConnection,
} from "./connections-model.fixtures";

const service = (data: ConnectionsInput, key: string) => {
  const row = buildAllServices(data).find((entry) => entry.key === key);
  if (!row) throw new Error(`Missing service: ${key}`);
  return row;
};
describe("project connectors", () => {
  const keyMethod = {
    id: "token",
    type: "apiKey" as const,
    label: "Token",
    fields: [{ name: "token", label: "Token", env: "ACME_TOKEN" }],
    available: true,
    unavailableReason: null,
    unavailableMessage: null,
  };
  const fromRepo = (
    overrides: Parameters<typeof connector>[0] = {},
  ): ReturnType<typeof connector> =>
    connector({
      id: "acme-docs",
      source: "project",
      label: "Acme Docs",
      auth: [keyMethod],
      ...overrides,
    });
  const repoConnection = (
    overrides: Partial<
      NonNullable<ReturnType<typeof connector>["connection"]>
    > = {},
  ) => ({
    id: fixtureId(7),
    name: "acme-docs",
    state: "ready" as const,
    reasonCode: null,
    method: "token",
    optionChoices: {},
    fields: { token: { project: "ACME_TOKEN" } },
    ...overrides,
  });

  test("are listed 'From your repo' before they're connected, with a connect form from their auth", () => {
    const data = input({ connectors: [fromRepo()] });
    const row = buildConnectedRows(data).find(
      (entry) => entry.key === "project-acme-docs",
    );
    expect(row?.source).toBe("project");
    expect(SOURCE_LABELS[row?.source ?? "catalog"]).toBe("From your repo");
    expect(row?.flags).toEqual([]);
    expect(row?.capabilities[0]?.methods).toEqual([
      {
        type: "apiKey",
        id: "token",
        label: "Token",
        fields: keyMethod.fields,
      },
    ]);
  });

  test("a project connector with a catalog connector's id gets its own row", () => {
    const rows = buildAllServices(
      input({
        connectors: [
          connector({ id: "notion", label: "Notion" }),
          fromRepo({ id: "notion" }),
        ],
      }),
    );
    expect(
      rows
        .filter((row) => row.label === "Notion" || row.label === "Acme Docs")
        .map((row) => [row.key, row.source]),
    ).toEqual([
      ["notion", "catalog"],
      ["project-notion", "project"],
    ]);
  });

  test("a connection the project's code changed under needs approval", () => {
    const connection = managedConnection({
      id: fixtureId(7),
      name: "acme-docs",
      label: "Acme Docs",
      preset: null,
      projectConnectorId: fixtureId(8),
      state: "reconnect_required",
      reasonCode: "connector_definition_changed",
    });
    const row = service(
      input({
        connectors: [
          fromRepo({
            connection: repoConnection({
              state: "reconnect_required",
              reasonCode: "connector_definition_changed",
            }),
          }),
        ],
        mcpConnections: [connection],
      }),
      "project-acme-docs",
    );
    expect(row.flags).toEqual(["needs_approval"]);
    expect(FLAG_LABELS.needs_approval).toBe("Needs approval");
    expect(row.capabilities[0]?.summary).toBe("Needs approval");
    expect(row.capabilities[0]?.targets).toEqual([{ type: "mcp", connection }]);
    expect(
      buildAllServices(input({ mcpConnections: [connection] })).some(
        (entry) => entry.source === "custom",
      ),
    ).toBe(false);
  });

  test("an orphaned connector can't be connected but keeps its connection", () => {
    const orphan = service(
      input({ connectors: [fromRepo({ orphaned: true })] }),
      "project-acme-docs",
    );
    expect(orphan.flags).toEqual(["orphaned"]);
    expect(FLAG_LABELS.orphaned).toBe("No longer in code");
    expect(orphan.capabilities[0]?.methods).toEqual([]);
    expect(orphan.capabilities[0]?.unavailableText).toContain(
      "No longer in code",
    );
    const connected = service(
      input({
        connectors: [
          fromRepo({ orphaned: true, connection: repoConnection() }),
        ],
      }),
      "project-acme-docs",
    );
    expect(connected.capabilities[0]?.state).toBe("on");
  });

  test("a connector without auth is set on each machine", () => {
    const row = service(
      input({
        connectors: [
          fromRepo({ auth: [], signsIn: false, isSetOnEachMachine: true }),
        ],
      }),
      "project-acme-docs",
    );
    expect(row.flags).toEqual(["set_on_each_machine"]);
    expect(FLAG_LABELS.set_on_each_machine).toBe("Set on each machine");
    expect(row.capabilities[0]?.unavailableText).toContain(
      "Set on each machine",
    );
  });

  test("OAuth with a supplied client is CLI-only", () => {
    const row = service(
      input({
        connectors: [
          fromRepo({
            auth: [
              {
                id: "oauth",
                type: "oauth",
                label: null,
                fields: [],
                available: true,
                unavailableReason: null,
                unavailableMessage: null,
                suppliedRedirectUri: "http://127.0.0.1:4567/cb",
              },
            ],
          }),
        ],
      }),
      "project-acme-docs",
    );
    expect(row.capabilities[0]?.methods).toEqual([]);
    expect(row.capabilities[0]?.unavailableText).toContain(
      "scarn connections connect acme-docs",
    );
  });
});

describe("source badges", () => {
  test("catalog services and custom connections carry their source", () => {
    const custom = managedConnection();
    const rows = buildAllServices(input({ mcpConnections: [custom] }));
    expect(rows.find((row) => row.key === "github-app")?.source).toBe("catalog");
    expect(rows.find((row) => row.key === `custom-${custom.id}`)?.source).toBe(
      "custom",
    );
  });
});

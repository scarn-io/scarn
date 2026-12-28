import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProjectConnector } from "../src/lib/connections-key";
import { pushConnectorsSection } from "../src/lib/push-connectors-report";
import {
  readPushedConnectors,
  type PushedConnectors,
} from "../src/lib/push-mcp-server-urls";

/**
 * The "Connectors" section `scarn pipelines push` prints: new, needing
 * approval and orphaned project connectors, plus how to connect a new one.
 */

const pushed = (overrides: Partial<PushedConnectors>): PushedConnectors => ({
  published: [],
  created: [],
  unchanged: [],
  orphaned: [],
  reconnectRequired: [],
  ...overrides,
});

const projectConnector = (
  id: string,
  type: "oauth" | "apiKey",
): ProjectConnector =>
  ({
    id,
    source: "project",
    orphaned: false,
    label: id,
    options: [],
    signsIn: true,
    connection: null,
    auth: [
      {
        id: type === "oauth" ? "oauth" : "token",
        type,
        fields:
          type === "apiKey"
            ? [{ name: "token", label: "Token", env: "TOKEN" }]
            : [],
        available: true,
      },
    ],
  }) as unknown as ProjectConnector;

describe("pushConnectorsSection", () => {
  test("lists new, needing approval and orphaned connectors with connect hints", async () => {
    const lines = await pushConnectorsSection(
      pushed({
        published: ["acme", "keyed", "changed"],
        created: ["acme", "keyed"],
        orphaned: ["old"],
        reconnectRequired: [
          { connectionId: "c-1", connectorId: "changed" },
          { connectionId: "c-2", connectorId: "changed" },
        ],
      }),
      () =>
        Promise.resolve([
          projectConnector("acme", "oauth"),
          projectConnector("keyed", "apiKey"),
        ]),
    );

    expect(lines).toEqual([
      "Connectors",
      "  acme: new",
      "  keyed: new",
      "  changed: needs approval: run `scarn connections reconnect changed` or open Settings → Connections",
      "  old: no longer in code",
      "  connect acme: run `scarn connections connect acme`",
      "  connect keyed: run `scarn connections set-key keyed --field token=<secret name>`",
    ]);
  });

  test("prints nothing when nothing needs saying", async () => {
    const lines = await pushConnectorsSection(
      pushed({ published: ["acme"], unchanged: ["keyed"] }),
      () => Promise.reject(new Error("not called")),
    );

    expect(lines).toEqual([]);
  });

  test("leaves the hints out when the connectors can't be read", async () => {
    const lines = await pushConnectorsSection(
      pushed({ published: ["acme"], created: ["acme"] }),
      () => Promise.reject(new Error("offline")),
    );

    expect(lines).toEqual(["Connectors", "  acme: new"]);
  });
});

describe("readPushedConnectors", () => {
  const withResult = (content: string, check: (path: string) => void) => {
    const dir = mkdtempSync(join(tmpdir(), "scarn-push-connectors-"));
    try {
      const path = join(dir, "result.json");
      writeFileSync(path, content, "utf8");
      check(path);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  test("reads what the push script recorded", () => {
    const connectors = pushed({ published: ["acme"], created: ["acme"] });
    withResult(JSON.stringify({ mcpServers: [], connectors }), (path) => {
      expect(readPushedConnectors(path)).toEqual(connectors);
    });
  });

  test("is null for a push script that recorded no connectors", () => {
    withResult(JSON.stringify({ mcpServers: [] }), (path) => {
      expect(readPushedConnectors(path)).toBeNull();
    });
  });
});

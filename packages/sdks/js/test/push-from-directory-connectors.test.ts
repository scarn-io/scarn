import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pushFromDirectory } from "../src/push/push-from-directory";
import {
  BASE_URL,
  json,
  makeMockFetch,
  type CapturedRequest,
  viaGlobalFetch,
} from "./push-from-directory-fixtures";

const CONNECTORS = JSON.stringify(
  new URL("../src/connectors/index.ts", import.meta.url).href,
);
const STEPS = JSON.stringify(
  new URL("../src/definitions/steps/index.ts", import.meta.url).href,
);

const TOOLY_JS = `
import { defineConnector, Mcp } from ${CONNECTORS};
import { defineStep } from ${STEPS};
export const tooly = defineConnector({
  id: "tooly", label: "Tooly", description: "Tools.", backend: Mcp.ref("tooly"),
});
export const useTooly = defineStep({
  key: "use-tooly", name: "Use tooly", agentPrompt: "Go", connectors: { tooly },
});
`;

describe("pushFromDirectory project connectors", () => {
  const previousFetch = globalThis.fetch;
  let dir: string;
  let requests: CapturedRequest[];
  let messages: string[];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "scarn-pfd-connectors-"));
    requests = [];
    messages = [];
  });

  afterEach(() => {
    globalThis.fetch = previousFetch;
    rmSync(dir, { recursive: true, force: true });
  });

  const push = (files: Record<string, string>) => {
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(dir, name), content);
    }
    return pushFromDirectory(dir, {
      baseUrl: BASE_URL,
      projectId: "proj-conn",
      fetch: viaGlobalFetch,
      log: (message) => messages.push(message),
    });
  };

  const connectorPuts = () =>
    requests.filter(
      (r) =>
        r.method === "PUT" &&
        r.url.endsWith("/api/projects/proj-conn/connectors"),
    );

  test("sends the connectors before the steps, and reports what's unchanged next time", async () => {
    globalThis.fetch = makeMockFetch(requests);
    const first = await push({ "steps.js": TOOLY_JS });
    const second = await push({});

    expect(first.publishedConnectors).toEqual(["tooly"]);
    expect(first.createdConnectors).toEqual(["tooly"]);
    expect(second.unchangedConnectors).toEqual(["tooly"]);
    expect(connectorPuts().map((r) => r.body)).toEqual([
      {
        connectors: [
          {
            id: "tooly",
            label: "Tooly",
            description: "Tools.",
            options: [],
            backend: { type: "mcp-ref", name: "tooly" },
          },
        ],
      },
      {
        connectors: [
          {
            id: "tooly",
            label: "Tooly",
            description: "Tools.",
            options: [],
            backend: { type: "mcp-ref", name: "tooly" },
          },
        ],
      },
    ]);
    const writes = requests
      .filter((r) => r.method !== "GET")
      .map((r) => new URL(r.url).pathname);
    expect(writes.slice(0, 2)).toEqual([
      "/api/projects/proj-conn/connectors",
      "/api/step-definitions",
    ]);
    expect(messages).toContain("✓ connector tooly → new (steps.js)");
  });

  test("sends an empty list when no file has a connector, so the server orphans the rest", async () => {
    globalThis.fetch = makeMockFetch(requests, { serverConnectors: ["old"] });
    const result = await push({ "notes.js": "export const x = 1;\n" });

    expect(connectorPuts().map((r) => r.body)).toEqual([{ connectors: [] }]);
    expect(result.orphanedConnectors).toEqual(["old"]);
    expect(messages).toContain(
      "⚠ connector old: no longer in code; kept for its connection",
    );
  });

  test("reports the connections the server moved to reconnect_required", async () => {
    const mock = makeMockFetch(requests);
    globalThis.fetch = (async (input: string | URL | Request) => {
      const request = input as Request;
      if (request.url.endsWith("/connectors")) {
        return json({
          published: ["tooly"],
          created: [],
          unchanged: [],
          orphaned: [],
          reconnectRequired: [{ connectionId: "conn-1", connectorId: "tooly" }],
        });
      }
      return mock(input);
    }) as typeof globalThis.fetch;
    const result = await push({ "steps.js": TOOLY_JS });

    expect(result.reconnectRequiredConnections).toEqual([
      { connectionId: "conn-1", connectorId: "tooly" },
    ]);
    expect(messages).toContain(
      "⚠ connector tooly changed, so its connection needs approval: run `scarn connections reconnect tooly` or open Settings → Connections",
    );
  });

  test("logConnectors: false leaves the connector lines to the caller", async () => {
    globalThis.fetch = makeMockFetch(requests, { serverConnectors: ["old"] });
    writeFileSync(join(dir, "steps.js"), TOOLY_JS);
    const result = await pushFromDirectory(dir, {
      baseUrl: BASE_URL,
      projectId: "proj-conn",
      fetch: viaGlobalFetch,
      log: (message) => messages.push(message),
      logConnectors: false,
    });

    expect(result.createdConnectors).toEqual(["tooly"]);
    expect(result.orphanedConnectors).toEqual(["old"]);
    expect(messages.filter((line) => line.includes("connector "))).toEqual([]);
  });

  test("fails the push when the server rejects the connectors", async () => {
    globalThis.fetch = makeMockFetch(requests, {
      connectorsRouteMissing: true,
    });

    let message = "";
    try {
      await push({ "steps.js": TOOLY_JS });
    } catch (error) {
      message = String(error);
    }

    expect(message).toContain("Could not publish connectors: Not Found");
    expect(
      requests.filter(
        (r) => r.method !== "GET" && !r.url.endsWith("/connectors"),
      ),
    ).toEqual([]);
  });

  test("fails before uploading anything on a catalog id", async () => {
    globalThis.fetch = makeMockFetch(requests);
    const pushed = push({
      "steps.js": TOOLY_JS.replace('id: "tooly"', 'id: "linear"'),
    });

    let message = "";
    try {
      await pushed;
    } catch (error) {
      message = String(error);
    }

    expect(message).toContain("CONNECTOR_ID_RESERVED");
    expect(requests.filter((r) => r.method !== "GET")).toEqual([]);
  });
});

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseMcpToolLock } from "@scarn/shared-core/mcp-codegen";
import type { CliError } from "../src/lib/cli-error";
import {
  runMcpPull,
  type McpPullPorts,
  type McpPullSelection,
} from "../src/lib/mcp-pull";
import { connection } from "./design-managed-connections-fakes";
import { CREATE_TOOL, projectConnector, stdioServer } from "./mcp-pull-fakes";
import { createReporterRecorder } from "./utils";

let root: string;
let builderDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "scarn-mcp-pull-project-"));
  builderDir = join(root, ".scarn", "pipeline-builder");
  mkdirSync(builderDir, { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const mustNotConnect = {
  listTools: () => Promise.reject(new Error("must not connect")),
};

function ports(overrides: Partial<McpPullPorts> = {}): McpPullPorts {
  return {
    discoverServers: () => Promise.resolve([stdioServer()]),
    readToolEnv: () => Promise.resolve({}),
    mcpToolLister: mustNotConnect,
    importHandles: () => Promise.resolve({ handles: [], errors: [] }),
    resolveProject: () =>
      Promise.resolve({
        baseUrl: "https://scarn.test",
        projectId: "project-1",
      }),
    listManagedConnections: () =>
      Promise.resolve({ ok: true, connections: [] }),
    listManagedConnectionTools: () =>
      Promise.reject(new Error("no connection to list")),
    listProjectConnectors: () => Promise.resolve([]),
    ...overrides,
  };
}

async function pull(selection: McpPullSelection, pullPorts: McpPullPorts) {
  const recorder = createReporterRecorder();
  try {
    const result = await runMcpPull({
      builderDir,
      selection,
      check: false,
      reporter: recorder.reporter,
      ports: pullPorts,
      now: () => new Date("2026-12-01T00:00:00.000Z"),
    });
    return { result, error: undefined };
  } catch (error) {
    return { result: undefined, error: error as CliError };
  }
}

const mcpDir = () => join(builderDir, "mcp");

describe("scarn mcp pull <name> for a project connector", () => {
  test("lists a connected project connector's tools through its connection", async () => {
    const toolCalls: string[] = [];
    const { error, result } = await pull(
      { kind: "server", server: "acme-docs" },
      ports({
        discoverServers: () => Promise.resolve([]),
        listProjectConnectors: () =>
          Promise.resolve([
            projectConnector({ id: "notion", source: "catalog" }),
            projectConnector({
              id: "acme-docs",
              connection: { name: "notion" },
            }),
          ]),
        listManagedConnections: () =>
          Promise.resolve({ ok: true, connections: [connection()] }),
        listManagedConnectionTools: ({ connectionId }) => {
          toolCalls.push(connectionId);
          return Promise.resolve({ ok: true, tools: [CREATE_TOOL] });
        },
      }),
    );
    expect(error).toBeUndefined();
    expect(result?.pulled).toEqual(["acme-docs"]);
    expect(toolCalls).toEqual(["conn-1"]);
    const lock = readFileSync(join(mcpDir(), "acme-docs.lock.json"), "utf8");
    expect(parseMcpToolLock(lock).tools).toEqual([CREATE_TOOL]);
  });

  test("the repo's MCP config wins without listing the project's connectors", async () => {
    const listed: string[] = [];
    const { result } = await pull(
      { kind: "server", server: "docs" },
      ports({
        mcpToolLister: {
          listTools: () => {
            listed.push("lister");
            return Promise.reject(new Error("stop here"));
          },
        },
        listProjectConnectors: () => {
          listed.push("connectors");
          return Promise.resolve([projectConnector({ id: "docs" })]);
        },
      }),
    );
    expect(result).toBeUndefined();
    expect(listed).not.toContain("connectors");
  });

  test("a catalog entry's id isn't matched", async () => {
    const { error } = await pull(
      { kind: "server", server: "linear" },
      ports({
        listProjectConnectors: () =>
          Promise.resolve([
            projectConnector({
              id: "linear",
              source: "catalog",
              connection: { name: "linear" },
            }),
          ]),
      }),
    );
    expect(error?.code).toBe("mcp_server_not_found");
    expect(error?.message).toContain("Known servers: docs.");
  });

  test("an unconnected project connector says to connect it", async () => {
    const { error } = await pull(
      { kind: "server", server: "acme-docs" },
      ports({
        listProjectConnectors: () =>
          Promise.resolve([projectConnector({ id: "acme-docs" })]),
      }),
    );
    expect(error?.code).toBe("mcp_server_not_found");
    expect(error?.message).toContain(
      'The project connector "acme-docs" isn\'t connected.',
    );
    expect(existsSync(mcpDir())).toBe(false);
  });

  test("a machine-only project connector points at --handle", async () => {
    const { error } = await pull(
      { kind: "server", server: "acme-docs" },
      ports({
        listProjectConnectors: () =>
          Promise.resolve([
            projectConnector({ id: "acme-docs", isSetOnEachMachine: true }),
          ]),
      }),
    );
    expect(error?.code).toBe("mcp_server_not_found");
    expect(error?.message).toContain("--handle <file>#<export>");
  });

  test("an unknown name still fails when the connectors can't be listed", async () => {
    const { error } = await pull(
      { kind: "server", server: "nope" },
      ports({
        resolveProject: () => Promise.reject(new Error("not signed in")),
      }),
    );
    expect(error?.code).toBe("mcp_server_not_found");
    expect(error?.message).toContain(
      "couldn't list the project's connectors: not signed in",
    );
    expect(error?.message).toContain("Known servers: docs.");
  });
});

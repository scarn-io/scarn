import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { importConnectorsViaSubprocess } from "../src/lib/mcp-handle-import";
import { MCP_HANDLES_SCRIPT_FILENAME } from "../src/templates/mcp-handles-script";

/**
 * Runs the real connector-import script with bun. The builder directory lives
 * under `apps/cli` so `@scarn/sdk` resolves from the workspace's
 * `node_modules`, as it does from a user's installed builder directory.
 */

let builderDir: string;

beforeEach(() => {
  builderDir = mkdtempSync(join(import.meta.dir, ".tmp-mcp-handles-"));
  writeFileSync(join(builderDir, "bun.lock"), "");
  writeFileSync(
    join(builderDir, "connectors.ts"),
    `import { Auth, defineConnector, Http, Mcp } from "@scarn/sdk/connectors";
import { Env, mcpTool, mcpToolCatalog, z } from "@scarn/sdk/steps";

const docsTools = mcpToolCatalog({
  source: { server: "docs" },
  tools: { search: mcpTool({ name: "search", input: z.object({ q: z.string() }) }) },
});

export const docs = defineConnector({
  id: "docs-prod",
  label: "Docs",
  backend: Mcp.remote("https://docs.example.com/mcp", {
    headers: {
      Authorization: Env.template\`Bearer \${Env.inherit({ from: "DOCS_TOKEN", secret: true })}\`,
    },
  }),
  tools: docsTools,
});

export const local = defineConnector({
  id: "local-docs",
  label: "Local docs",
  backend: Mcp.local(["node", "server.js"], {
    environment: { KEY: Env.inherit({ from: "LOCAL_KEY", secret: true }) },
  }),
});

export const notion = defineConnector({
  id: "notion",
  label: "Notion",
  backend: Mcp.remote("https://mcp.notion.com/mcp"),
  auth: { oauth: Auth.oauth() },
});

export const api = defineConnector({
  id: "api",
  label: "API",
  backend: Http.api({
    baseUrl: "https://api.example.com",
    operations: [{ name: "list_items", description: "", method: "GET", path: "/items" }],
  }),
});

export const notAConnector = { id: "x" };
`,
  );
  writeFileSync(join(builderDir, "broken.ts"), "throw new Error('boom');\n");
});

afterEach(() => {
  rmSync(builderDir, { recursive: true, force: true });
});

describe("importConnectorsViaSubprocess", () => {
  test("reads the MCP server of every connector that mounts one", async () => {
    const imported = await importConnectorsViaSubprocess({ builderDir });

    expect(imported.handles).toEqual([
      {
        file: "connectors.ts",
        exportName: "docs",
        name: "docs-prod",
        connection: {
          type: "remote",
          url: "https://docs.example.com/mcp",
          headers: { Authorization: "Bearer {env:DOCS_TOKEN}" },
        },
        catalogServer: "docs",
      },
      {
        file: "connectors.ts",
        exportName: "local",
        name: "local-docs",
        connection: {
          type: "local",
          command: ["node", "server.js"],
          environment: { KEY: "{env:LOCAL_KEY}" },
        },
        catalogServer: null,
      },
      {
        file: "connectors.ts",
        exportName: "notion",
        name: "notion",
        connection: {
          type: "remote",
          url: "https://mcp.notion.com/mcp",
          auth: { connection: "notion" },
        },
        catalogServer: null,
      },
    ]);
    expect(imported.errors).toEqual([{ file: "broken.ts", message: "boom" }]);
    expect(existsSync(join(builderDir, MCP_HANDLES_SCRIPT_FILENAME))).toBe(
      false,
    );
  });

  test("reads one export of one file", async () => {
    const imported = await importConnectorsViaSubprocess({
      builderDir,
      request: { file: "connectors.ts", exportName: "local" },
    });
    expect(imported.handles.map((handle) => handle.exportName)).toEqual([
      "local",
    ]);
  });

  test("rejects an installed @scarn/sdk older than the supported range", async () => {
    const sdkDir = join(builderDir, "node_modules", "@scarn", "sdk");
    mkdirSync(sdkDir, { recursive: true });
    writeFileSync(
      join(sdkDir, "package.json"),
      JSON.stringify({ name: "@scarn/sdk", version: "0.8.0" }),
    );
    let caught: unknown;
    try {
      await importConnectorsViaSubprocess({ builderDir });
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: "SDK_VERSION_UNSUPPORTED" });
    expect(existsSync(join(builderDir, MCP_HANDLES_SCRIPT_FILENAME))).toBe(
      false,
    );
  });
});

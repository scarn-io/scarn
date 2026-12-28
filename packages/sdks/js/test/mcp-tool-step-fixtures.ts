/** A shared tool catalog and connector for the MCP tool step tests. */
import { z } from "zod";
import {
  Auth,
  defineConnector,
  Mcp,
  type ConnectorBackend,
} from "../src/connectors";
import type { McpCheckInput } from "../src/connectors/connector-checks";
import { mcpTool, mcpToolCatalog } from "../src/definitions/steps";

export const searchInputJsonSchema = {
  type: "object",
  properties: { query: { type: "string" }, limit: { type: "number" } },
  required: ["query"],
};

export const searchOutputJsonSchema = {
  type: "object",
  properties: { results: { type: "array" } },
  required: ["results"],
};

export const notionTools = mcpToolCatalog({
  source: { server: "notion", lockHash: "sha256:abc" },
  tools: {
    search: mcpTool({
      name: "notion-search",
      title: "Search",
      description: "Search the workspace",
      input: z.object({ query: z.string(), limit: z.number().optional() }),
      inputJsonSchema: searchInputJsonSchema,
      output: z.object({ results: z.array(z.object({ title: z.string() })) }),
      outputJsonSchema: searchOutputJsonSchema,
    }),
    createPages: mcpTool({
      name: "notion_create_pages",
      input: z.object({
        parent: z.object({ page_id: z.string() }),
        pages: z.array(z.object({ title: z.string(), content: z.string() })),
      }),
    }),
  },
});

export const notion = defineConnector({
  id: "notion",
  label: "Notion",
  description: "The Notion workspace.",
  backend: Mcp.ref("notion"),
  auth: { oauth: Auth.oauth() },
  tools: notionTools,
});

/** A connector serving `notionTools` from `backend`, for tests that need another server. */
export function notionToolsConnector(
  id: string,
  backend: ConnectorBackend,
  healthChecks?: Record<string, McpCheckInput>,
) {
  return defineConnector({
    id,
    label: id,
    description: `The ${id} server.`,
    backend,
    ...(healthChecks === undefined ? {} : { healthChecks }),
    tools: notionTools,
  });
}

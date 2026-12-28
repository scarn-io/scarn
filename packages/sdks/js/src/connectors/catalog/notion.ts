import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { notionTools } from "../tools/notion.tools";

export const notionConnector = defineConnector({
  id: "notion",
  label: "Notion",
  description: "Search, read and edit Notion pages and databases.",
  backend: Mcp.remote("https://mcp.notion.com/mcp"),
  apiHosts: ["api.notion.com"],
  auth: { oauth: { type: "oauth" } },
  tools: notionTools,
});

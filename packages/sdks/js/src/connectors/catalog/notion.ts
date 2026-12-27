import { defineConnector } from "../define-connector";
import { notionTools } from "../tools/notion.tools";

export const notionConnector = defineConnector({
  id: "notion",
  label: "Notion",
  description: "Search, read and edit Notion pages and databases.",
  server: { type: "remote", url: "https://mcp.notion.com/mcp" },
  apiHosts: ["api.notion.com"],
  methods: { oauth: { type: "oauth" } },
  tools: notionTools,
});

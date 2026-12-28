import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { atlassianTools } from "../tools/atlassian.tools";

export const atlassianConnector = defineConnector({
  id: "atlassian",
  label: "Atlassian",
  description: "Search and read Jira work items and Confluence pages.",
  backend: Mcp.remote("https://mcp.atlassian.com/v2/mcp"),
  auth: { oauth: { type: "oauth" } },
  tools: atlassianTools,
});

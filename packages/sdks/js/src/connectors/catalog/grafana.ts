import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { grafanaTools } from "../tools/grafana.tools";

/**
 * Grafana Cloud's hosted MCP server. It signs in with OAuth only;
 * self-hosted Grafana isn't covered.
 */
export const grafanaConnector = defineConnector({
  id: "grafana",
  label: "Grafana",
  description:
    "Search Grafana Cloud dashboards, query data sources and read alerts and incidents.",
  backend: Mcp.remote("https://mcp.grafana.com/mcp"),
  auth: { oauth: { type: "oauth" } },
  tools: grafanaTools,
});

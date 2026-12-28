import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { datadogTools } from "../tools/datadog.tools";

/**
 * Datadog's MCP server, one per site (https://docs.datadoghq.com/mcp_server/setup/).
 * `DD_ACCESS_TOKEN` is the name Datadog's own `pup` and `datadog-ci` read
 * for a personal or service access token.
 *
 * `oauth` is held back on the server (core preset `unavailable`) because
 * Datadog may need Scarn's redirect URL allow-listed in each org, or a
 * partner registration. Until that's confirmed, only `token` and `keys`
 * can be connected.
 */
export const datadogConnector = defineConnector({
  id: "datadog",
  label: "Datadog",
  description:
    "Query Datadog logs, metrics, traces, monitors, dashboards and incidents.",
  options: {
    site: {
      label: "Datadog site",
      env: "DD_SITE",
      default: "datadoghq.com",
      choices: {
        "datadoghq.com": "US1",
        "us3.datadoghq.com": "US3",
        "us5.datadoghq.com": "US5",
        "datadoghq.eu": "EU1",
        "ap1.datadoghq.com": "AP1",
        "ap2.datadoghq.com": "AP2",
        "uk1.datadoghq.com": "UK1",
      },
    },
  },
  backend: Mcp.remote("https://mcp.{site}/v1/mcp"),
  auth: {
    oauth: { type: "oauth" },
    token: {
      type: "apiKey",
      label: "Personal or service access token",
      fields: {
        token: { label: "Access token", env: "DD_ACCESS_TOKEN" },
      },
      headers: { Authorization: "Bearer {token}" },
    },
    keys: {
      type: "apiKey",
      label: "API and application keys (not recommended)",
      fields: {
        apiKey: { label: "API key", env: "DD_API_KEY" },
        appKey: { label: "Application key", env: "DD_APPLICATION_KEY" },
      },
      headers: {
        "DD-API-KEY": "{apiKey}",
        "DD-APPLICATION-KEY": "{appKey}",
      },
    },
  },
  tools: datadogTools,
});

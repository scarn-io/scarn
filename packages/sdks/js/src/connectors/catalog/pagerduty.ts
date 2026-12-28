import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { pagerdutyTools } from "../tools/pagerduty.tools";

/**
 * PagerDuty's hosted MCP server, one per service region
 * (https://docs.pagerduty.com/ai-automation/advance/pagerduty-mcp-server).
 * PagerDuty offers no client registration and accepts client ID metadata
 * documents only from the clients it lists, so OAuth signs in with a
 * confidential client (a PagerDuty Scoped OAuth app) the Scarn server's
 * operator sets.
 */
export const pagerdutyConnector = defineConnector({
  id: "pagerduty",
  label: "PagerDuty",
  description:
    "Read and manage PagerDuty incidents, services, on-call schedules and escalation policies.",
  options: {
    region: {
      label: "Service region",
      default: "pagerduty.com",
      choices: {
        "pagerduty.com": "US",
        "eu.pagerduty.com": "EU",
      },
    },
  },
  backend: Mcp.remote("https://mcp.{region}/mcp"),
  apiHosts: ["api.pagerduty.com", "api.eu.pagerduty.com"],
  auth: { oauth: { type: "oauth" } },
  tools: pagerdutyTools,
});

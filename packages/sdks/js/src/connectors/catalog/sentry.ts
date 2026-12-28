import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { sentryTools } from "../tools/sentry.tools";

export const sentryConnector = defineConnector({
  id: "sentry",
  label: "Sentry",
  description: "Search Sentry issues, errors and events.",
  backend: Mcp.remote("https://mcp.sentry.dev/mcp"),
  apiHosts: ["sentry.io"],
  auth: { oauth: { type: "oauth" } },
  tools: sentryTools,
});

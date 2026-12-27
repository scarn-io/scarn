import { defineConnector } from "../define-connector";
import { sentryTools } from "../tools/sentry.tools";

export const sentryConnector = defineConnector({
  id: "sentry",
  label: "Sentry",
  description: "Search Sentry issues, errors and events.",
  server: { type: "remote", url: "https://mcp.sentry.dev/mcp" },
  apiHosts: ["sentry.io"],
  methods: { oauth: { type: "oauth" } },
  tools: sentryTools,
});

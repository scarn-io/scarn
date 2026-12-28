import { Http } from "../backend";
import { defineConnector } from "../define-connector";
import { healthchecksTools } from "../tools/healthchecks.tools";
import { operations } from "./healthchecks.operations";

/**
 * Healthchecks.io's Management API (https://healthchecks.io/docs/api/),
 * served as MCP by the relay: Healthchecks.io has no MCP server of its own.
 * API keys are per project; a read-only key is enough for checks, flips
 * and badges. `HEALTHCHECKS_API_KEY` is the name its own docs examples use
 * for the key.
 */
export const healthchecksConnector = defineConnector({
  id: "healthchecks",
  label: "Healthchecks.io",
  description:
    "Read Healthchecks.io cron and heartbeat checks, their pings, status changes and integrations.",
  backend: Http.api({ baseUrl: "https://healthchecks.io/api/v3", operations }),
  apiHosts: ["healthchecks.io"],
  auth: {
    key: {
      type: "apiKey",
      label: "Project API key",
      fields: {
        key: { label: "API key", env: "HEALTHCHECKS_API_KEY" },
      },
      headers: { "X-Api-Key": "{key}" },
    },
  },
  tools: healthchecksTools,
});

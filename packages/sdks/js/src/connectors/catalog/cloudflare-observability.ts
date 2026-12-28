import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { cloudflareObservabilityTools } from "../tools/cloudflare-observability.tools";

export const cloudflareObservabilityConnector = defineConnector({
  id: "cloudflare-observability",
  label: "Cloudflare Observability",
  description: "Query Cloudflare Workers logs and analytics.",
  backend: Mcp.remote("https://observability.mcp.cloudflare.com/mcp"),
  auth: { oauth: { type: "oauth" } },
  tools: cloudflareObservabilityTools,
});

import { defineConnector } from "../define-connector";
import { cloudflareObservabilityTools } from "../tools/cloudflare-observability.tools";

export const cloudflareObservabilityConnector = defineConnector({
  id: "cloudflare-observability",
  label: "Cloudflare Observability",
  description: "Query Cloudflare Workers logs and analytics.",
  server: {
    type: "remote",
    url: "https://observability.mcp.cloudflare.com/mcp",
  },
  methods: { oauth: { type: "oauth" } },
  tools: cloudflareObservabilityTools,
});

import { defineConnector } from "../define-connector";
import { vercelTools } from "../tools/vercel.tools";

/** Vercel's MCP server (https://vercel.com/docs/mcp/vercel-mcp). It signs in with OAuth only. */
export const vercelConnector = defineConnector({
  id: "vercel",
  label: "Vercel",
  description:
    "Read Vercel projects, deployments and build logs, and search Vercel's docs.",
  server: { type: "remote", url: "https://mcp.vercel.com" },
  apiHosts: ["api.vercel.com"],
  methods: { oauth: { type: "oauth" } },
  tools: vercelTools,
});

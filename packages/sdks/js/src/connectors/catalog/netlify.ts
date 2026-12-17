import { defineConnector } from "../define-connector";
import { netlifyTools } from "../tools/netlify.tools";

export const netlifyConnector = defineConnector({
  id: "netlify",
  label: "Netlify",
  description: "Manage Netlify sites, deploys and environment variables.",
  server: { type: "remote", url: "https://netlify-mcp.netlify.app/mcp" },
  methods: { oauth: { type: "oauth" } },
  tools: netlifyTools,
});

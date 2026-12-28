import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { netlifyTools } from "../tools/netlify.tools";

export const netlifyConnector = defineConnector({
  id: "netlify",
  label: "Netlify",
  description: "Manage Netlify sites, deploys and environment variables.",
  backend: Mcp.remote("https://netlify-mcp.netlify.app/mcp"),
  auth: { oauth: { type: "oauth" } },
  tools: netlifyTools,
});

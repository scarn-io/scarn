import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { githubTools } from "../tools/github.tools";

/**
 * GitHub's remote MCP server. It takes an OAuth grant or a personal access
 * token as a bearer token; `GITHUB_PERSONAL_ACCESS_TOKEN` is the name
 * GitHub's own `github-mcp-server` reads. OAuth signs in with a confidential
 * client the Scarn server's operator sets; until then the server reports it
 * unavailable.
 */
export const githubConnector = defineConnector({
  id: "github",
  label: "GitHub",
  description:
    "Read and manage GitHub repositories, issues, pull requests and Actions.",
  backend: Mcp.remote("https://api.githubcopilot.com/mcp/"),
  apiHosts: ["api.github.com"],
  auth: {
    oauth: { type: "oauth" },
    token: {
      type: "apiKey",
      label: "Personal access token",
      fields: {
        token: {
          label: "Personal access token",
          env: "GITHUB_PERSONAL_ACCESS_TOKEN",
        },
      },
      headers: { Authorization: "Bearer {token}" },
    },
  },
  tools: githubTools,
});

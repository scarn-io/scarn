import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { gitlabTools } from "../tools/gitlab.tools";

/**
 * GitLab's MCP server on gitlab.com
 * (https://docs.gitlab.com/user/gitlab_duo/model_context_protocol/mcp_server/).
 * It takes an OAuth grant or a personal access token as a bearer token.
 * gitlab.com's authorization server advertises client secrets only, no
 * public-client token auth, so OAuth signs in with a confidential client
 * (a gitlab.com OAuth application with the `mcp` scope) the Scarn server's
 * operator sets. Self-managed GitLab isn't covered.
 */
export const gitlabConnector = defineConnector({
  id: "gitlab",
  label: "GitLab",
  description:
    "Read and manage GitLab projects, issues, merge requests and pipelines on gitlab.com.",
  backend: Mcp.remote("https://gitlab.com/api/v4/mcp"),
  apiHosts: ["gitlab.com"],
  auth: {
    oauth: { type: "oauth" },
    token: {
      type: "apiKey",
      label: "Personal access token",
      fields: {
        token: {
          label: "Personal access token",
          env: "GITLAB_PERSONAL_ACCESS_TOKEN",
        },
      },
      headers: { Authorization: "Bearer {token}" },
    },
  },
  tools: gitlabTools,
});

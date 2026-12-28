import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { slackTools } from "../tools/slack.tools";

/**
 * Slack's hosted MCP server (https://docs.slack.dev/ai/slack-mcp-server/):
 * Streamable HTTP at `https://mcp.slack.com/mcp`, confidential OAuth with a
 * registered Slack app's client id and secret, no dynamic registration.
 * The Scarn server holds its OAuth back until it has been tested end to end
 * in a real workspace.
 */
export const slackConnector = defineConnector({
  id: "slack",
  label: "Slack",
  description: "Search Slack channels and messages, and send messages.",
  backend: Mcp.remote("https://mcp.slack.com/mcp"),
  apiHosts: ["slack.com"],
  auth: { oauth: { type: "oauth" } },
  tools: slackTools,
});

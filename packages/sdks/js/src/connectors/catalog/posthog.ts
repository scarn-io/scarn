import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { posthogTools } from "../tools/posthog.tools";

export const posthogConnector = defineConnector({
  id: "posthog",
  label: "PostHog",
  description:
    "Query PostHog analytics, feature flags, experiments and errors.",
  backend: Mcp.remote("https://mcp.posthog.com/mcp"),
  auth: { oauth: { type: "oauth" } },
  tools: posthogTools,
});

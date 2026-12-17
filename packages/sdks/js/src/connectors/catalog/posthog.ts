import { defineConnector } from "../define-connector";
import { posthogTools } from "../tools/posthog.tools";

export const posthogConnector = defineConnector({
  id: "posthog",
  label: "PostHog",
  description:
    "Query PostHog analytics, feature flags, experiments and errors.",
  server: { type: "remote", url: "https://mcp.posthog.com/mcp" },
  methods: { oauth: { type: "oauth" } },
  tools: posthogTools,
});

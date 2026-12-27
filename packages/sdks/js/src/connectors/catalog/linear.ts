import { defineConnector } from "../define-connector";
import { linearTools } from "../tools/linear.tools";

export const linearConnector = defineConnector({
  id: "linear",
  label: "Linear",
  description: "Find, create and update Linear issues, projects and comments.",
  server: { type: "remote", url: "https://mcp.linear.app/mcp" },
  apiHosts: ["api.linear.app"],
  methods: { oauth: { type: "oauth" } },
  tools: linearTools,
});

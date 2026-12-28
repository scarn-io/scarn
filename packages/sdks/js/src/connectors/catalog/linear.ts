import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { linearTools } from "../tools/linear.tools";

export const linearConnector = defineConnector({
  id: "linear",
  label: "Linear",
  description: "Find, create and update Linear issues, projects and comments.",
  backend: Mcp.remote("https://mcp.linear.app/mcp"),
  apiHosts: ["api.linear.app"],
  auth: { oauth: { type: "oauth" } },
  tools: linearTools,
});

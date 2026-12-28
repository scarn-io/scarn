import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { neonTools } from "../tools/neon.tools";

export const neonConnector = defineConnector({
  id: "neon",
  label: "Neon",
  description:
    "Manage Neon Postgres projects, branches and databases, and run SQL.",
  backend: Mcp.remote("https://mcp.neon.tech/mcp"),
  auth: { oauth: { type: "oauth" } },
  tools: neonTools,
});

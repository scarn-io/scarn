import { defineConnector } from "../define-connector";
import { neonTools } from "../tools/neon.tools";

export const neonConnector = defineConnector({
  id: "neon",
  label: "Neon",
  description:
    "Manage Neon Postgres projects, branches and databases, and run SQL.",
  server: { type: "remote", url: "https://mcp.neon.tech/mcp" },
  methods: { oauth: { type: "oauth" } },
  tools: neonTools,
});

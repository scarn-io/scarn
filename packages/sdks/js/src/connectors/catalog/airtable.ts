import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { airtableTools } from "../tools/airtable.tools";

/**
 * Airtable's MCP server
 * (https://support.airtable.com/docs/using-the-airtable-mcp-server). It
 * takes a personal access token as a bearer token; `AIRTABLE_PAT` is the
 * name Airtable's own setup docs use.
 *
 * `oauth` is held back on the server (core preset `unavailable`) because
 * Airtable's authorization-server metadata lists no `grant_types_supported`, which Scarn's discovery requires
 * (checked 2026-12-27).
 */
export const airtableConnector = defineConnector({
  id: "airtable",
  label: "Airtable",
  description: "Read and update Airtable bases, tables, records and comments.",
  backend: Mcp.remote("https://mcp.airtable.com/mcp"),
  apiHosts: ["api.airtable.com"],
  auth: {
    oauth: { type: "oauth" },
    token: {
      type: "apiKey",
      label: "Personal access token",
      fields: {
        token: { label: "Personal access token", env: "AIRTABLE_PAT" },
      },
      headers: { Authorization: "Bearer {token}" },
    },
  },
  tools: airtableTools,
});

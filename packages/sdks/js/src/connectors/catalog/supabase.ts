import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { supabaseTools } from "../tools/supabase.tools";

/**
 * Supabase's MCP server (https://supabase.com/docs/guides/ai-tools/mcp).
 * It takes an OAuth grant or a personal access token as a bearer token;
 * `SUPABASE_ACCESS_TOKEN` is the name Supabase's own MCP server reads.
 *
 * Supabase's read-only mode is the `?read_only=true` query parameter, but a
 * connector URL can't carry a query string. OAuth is read-only through its
 * grant instead: it signs in with a confidential client (a Supabase OAuth
 * app with scoped access) the Scarn server's operator sets, and asks only
 * for read scopes, so `execute_sql` runs as a read-only Postgres user. A
 * personal access token isn't limited this way.
 */
export const supabaseConnector = defineConnector({
  id: "supabase",
  label: "Supabase",
  description:
    "Read Supabase projects, tables, logs and edge functions, and run read-only SQL.",
  backend: Mcp.remote("https://mcp.supabase.com/mcp"),
  apiHosts: ["api.supabase.com"],
  auth: {
    oauth: { type: "oauth" },
    token: {
      type: "apiKey",
      label: "Personal access token (can write)",
      fields: {
        token: { label: "Access token", env: "SUPABASE_ACCESS_TOKEN" },
      },
      headers: { Authorization: "Bearer {token}" },
    },
  },
  tools: supabaseTools,
});

import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { googleDocsTools } from "../tools/google-docs.tools";

export const googleDocsConnector = defineConnector({
  id: "google-docs",
  label: "Google Docs",
  description: "Read and edit Google Docs by document ID.",
  backend: Mcp.remote("https://docsmcp.googleapis.com/mcp/v1self"),
  auth: { oauth: { type: "oauth" } },
  tools: googleDocsTools,
});

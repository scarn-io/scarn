import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { googleSheetsTools } from "../tools/google-sheets.tools";

export const googleSheetsConnector = defineConnector({
  id: "google-sheets",
  label: "Google Sheets",
  description:
    "Read and edit Google Sheets values, formulas and tabs by spreadsheet ID.",
  backend: Mcp.remote("https://sheetsmcp.googleapis.com/mcp/v1self"),
  auth: { oauth: { type: "oauth" } },
  tools: googleSheetsTools,
});

import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { googleSlidesTools } from "../tools/google-slides.tools";

export const googleSlidesConnector = defineConnector({
  id: "google-slides",
  label: "Google Slides",
  description:
    "Read, preview and edit Google Slides presentations by presentation ID.",
  backend: Mcp.remote("https://slidesmcp.googleapis.com/mcp/v1self"),
  auth: { oauth: { type: "oauth" } },
  tools: googleSlidesTools,
});

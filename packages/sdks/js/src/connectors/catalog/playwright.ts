import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { playwrightTools } from "../tools/playwright.tools";

/** A local server, so it can't use a connection: "Set on each machine". */
export const playwrightConnector = defineConnector({
  id: "playwright",
  label: "Playwright",
  description:
    "Drive a headless browser: open pages, click, type, read the page and take screenshots.",
  backend: Mcp.local(["npx", "-y", "@playwright/mcp@0.0.68", "--headless"]),
  tools: playwrightTools,
});

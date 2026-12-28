/**
 * The code step behind `code-step-mcp-bridge-container.integration.test.ts`.
 * The test bundles this module with the SDK (the container sees only the
 * workspace) and commits the bundle under `.scarn/pipeline-builder/`. The step
 * calls the dependency-free fixture server (`e2e-tool-mcp.mjs`, committed at
 * {@link TOOL_SERVER_PATH}) three times through `context.connectors` and returns the
 * results.
 */
import { defineConnector, Mcp } from "@scarn/sdk/connectors";
import { codeStep } from "@scarn/sdk/definitions/steps";

export const TOOL_SERVER_PATH = ".scarn/e2e-tool-mcp.mjs";
export const CODE_STEP_KEY = "integration-step";

const tooly = defineConnector({
  id: "tooly",
  label: "Tooly",
  description: "The dependency-free fixture MCP server.",
  backend: Mcp.local(["bun", TOOL_SERVER_PATH]),
});

export const bridgeStep = codeStep({
  key: CODE_STEP_KEY,
  name: "Integration Step",
  connectors: { tooly },
  fn: async (_input, { connectors }) => ({
    results: [
      await connectors.tooly.call("lookup", { query: "alpha" }),
      await connectors.tooly.call("lookup", { query: "missing" }),
      await connectors.tooly.call("file_report", { title: "Weekly" }),
    ],
  }),
});

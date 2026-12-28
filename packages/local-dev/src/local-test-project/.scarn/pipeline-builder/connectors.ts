/**
 * The shop's connectors. `inventory` is the inventory MCP server
 * (`../inventory-mcp.mjs`), bound to its typed catalog.
 * `mcp/inventory.tools.ts` is generated from the server's `tools/list`;
 * don't edit it.
 */
import { defineConnector, Mcp } from "@scarn/sdk/connectors";
import { inventoryTools } from "./mcp/inventory.tools";

export const inventory = defineConnector({
  id: "inventory",
  label: "Inventory",
  description: "The shop's stock levels and reservations.",
  backend: Mcp.local(["bun", ".scarn/inventory-mcp.mjs"]),
  tools: inventoryTools,
});

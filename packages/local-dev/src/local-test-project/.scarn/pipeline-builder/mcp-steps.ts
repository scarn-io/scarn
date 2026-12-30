/**
 * `ld-codestep-with-mcp`'s steps, both typed from the inventory catalog and run on the
 * managed `bun1` runtime, where the worker starts the stdio server.
 *
 * - `lookupSku` is an MCP tool step: its input is `lookup_sku`'s arguments
 *   and its result the tool's typed output, so the pipeline routes on
 *   `r.result.found`.
 * - `reserveOrder` is a code step that calls the same server through
 *   `context.connectors`: it re-reads the stock, fails with its declared
 *   `Order.OutOfStock` when the order doesn't fit, and otherwise reserves it.
 */
import {
  defineCodeStep,
  Runtime,
  type CodeStepContext,
} from "@scarn/sdk/steps";
import { z } from "zod";

import { inventory } from "./connectors";

const environment = { runtime: Runtime.managed.bun1() };
const stepConnectors = { inventory };

export const lookupSku = inventory.tools.lookupSku.step({
  key: "lookup-sku",
  environment,
});

/**
 * `reserve-order`'s `fn`, exported so a unit test can pass
 * `createFakeConnectorClients({ inventory }, ...)` as `connectors`, `failStep` as
 * `fail` and `createFakeRun()` as `run`.
 */
export async function reserveOrderFn(
  { sku, quantity }: { sku: string; quantity: number },
  {
    connectors,
    fail,
  }: CodeStepContext<typeof stepConnectors, "Order.OutOfStock">,
) {
  const { inStock } = await connectors.inventory.lookupSku({ sku });
  if (inStock < quantity) {
    fail(
      "Order.OutOfStock",
      `${sku}: ${String(inStock)} in stock, ordered ${String(quantity)}`,
    );
  }
  return connectors.inventory.reserveStock({ sku, quantity });
}

export const reserveOrder = defineCodeStep({
  key: "reserve-order",
  name: "Reserve the order",
  environment,
  connectors: stepConnectors,
  errors: ["Order.OutOfStock"],
  inputSchema: z.object({ sku: z.string(), quantity: z.number().int() }),
  resultSchema: z.object({
    reservationId: z.string(),
    remaining: z.number(),
  }),
  fn: reserveOrderFn,
});

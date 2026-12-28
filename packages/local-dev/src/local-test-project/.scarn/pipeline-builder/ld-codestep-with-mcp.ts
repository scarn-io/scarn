/**
 * Typed MCP calls with no agent: the `lookup-sku` tool step routes on the
 * catalog-typed `found`, then the `reserve-order` code step calls the
 * inventory server through `context.connectors`. A short stock fails it with the
 * declared `Order.OutOfStock`, which the pipeline catches. Its input's `sku`
 * and `quantity` are bound from the work item's fields by the default
 * automation.
 */
import { definePipeline, equal, fail, succeed } from "@scarn/sdk/pipelines";
import { z } from "zod";
import { lookupSku, reserveOrder } from "./mcp-steps";

const reserved = succeed("reserved");
const backordered = succeed("backordered");
const unknownSku = fail("unknown-sku", { error: "UnknownSku" });

export default definePipeline({
  key: "ld-codestep-with-mcp",
  title: "Local dev: typed MCP tool step and code step",
  input: z.object({ sku: z.string(), quantity: z.number().int() }),
  start: (run) => lookupSku({ sku: run.input.sku }),
  flow: (run) => [
    lookupSku.settings({ title: "Look up the SKU" }).next({
      routes: [
        {
          when: (r) => equal(r.result.found, true),
          to: (r) =>
            reserveOrder({
              sku: r.result.sku,
              quantity: run.input.quantity,
            }),
        },
      ],
      otherwise: unknownSku,
    }),
    reserveOrder
      .settings({ title: "Reserve the order" })
      .catch(["Order.OutOfStock"], backordered)
      .next(reserved),
  ],
});

import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { createServiceAuthenticated } from "./service-authenticated";
import { stdErrors } from "./task-run-route-helpers";
import { responseSchemas } from "../response-schemas";

export const OUTBOX_DISPATCH_DEFAULT_LIMIT = 100;
export const OUTBOX_DISPATCH_MAX_LIMIT = 1000;
export const OUTBOX_DISPATCH_DEFAULT_BUDGET_MS = 20_000;
export const OUTBOX_DISPATCH_MAX_BUDGET_MS = 40_000;

const outboxDispatchQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(OUTBOX_DISPATCH_MAX_LIMIT)
    .default(OUTBOX_DISPATCH_DEFAULT_LIMIT),
  budgetMs: z.coerce
    .number()
    .int()
    .min(1)
    .max(OUTBOX_DISPATCH_MAX_BUDGET_MS)
    .default(OUTBOX_DISPATCH_DEFAULT_BUDGET_MS),
});

const outboxDispatchResultSchema = z.object({
  claimed: z.number().int().nonnegative(),
  sent: z.number().int().nonnegative(),
  retrying: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  cancelled: z.number().int().nonnegative(),
  lost: z.number().int().nonnegative(),
  recovered: z.number().int().nonnegative(),
  unreadable: z.number().int().nonnegative(),
});

/**
 * Machine-to-machine sweep for the transactional outbox
 * (docs/plans/outbox.md, decision 11). AWS EventBridge calls it every minute
 * (see infra/outbox-dispatch-schedule.tf); a self-hosted install calls it from
 * its scheduler (apps/api/src/scheduler/jobs.ts). Authenticated with a shared
 * bearer token via `createServiceAuthenticated` against the dedicated
 * `OUTBOX_DISPATCH_CRON_SECRET`.
 *
 * It claims due messages across every registered topic, up to `limit`, stops
 * claiming new batches once `budgetMs` has passed, and recovers expired
 * leases. Both are optional query parameters, capped so one sweep stays well
 * under the API function timeout. The response counts each outcome.
 */
export const createOutboxDispatchRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createServiceAuthenticated("OUTBOX_DISPATCH_CRON_SECRET"))
    .post(
      "/internal/outbox/dispatch",
      {
        query: outboxDispatchQuerySchema,
        response: responseSchemas({
          200: outboxDispatchResultSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "dispatchOutbox",
          tags: ["Outbox"],
        },
      },
      async ({ query }) =>
        await appContext.outbox.dispatch({
          limit: query.limit,
          budgetMs: query.budgetMs,
        }),
    );

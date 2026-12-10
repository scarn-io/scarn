import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { sweepSlackEvents } from "@scarn/core/integrations/slack-events/application/sweep-slack-events";
import { createServiceAuthenticated } from "./service-authenticated";
import { stdErrors } from "./task-run-route-helpers";
import { responseSchemas } from "../response-schemas";
import {
  requireSlackSigningSecret,
  slackEventProcessingDeps,
} from "./slack-events";

export const SLACK_EVENTS_SWEEP_DEFAULT_LIMIT = 100;
export const SLACK_EVENTS_SWEEP_MAX_LIMIT = 500;

const sweepQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SLACK_EVENTS_SWEEP_MAX_LIMIT)
    .default(SLACK_EVENTS_SWEEP_DEFAULT_LIMIT),
});

const sweepResultSchema = z.object({
  found: z.number().int().nonnegative(),
  processed: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
});

/**
 * Machine-to-machine sweep of the Slack event inbox (Phase 4 and 7 of
 * `docs/plans/slack-integration.md`). AWS EventBridge calls it every minute
 * (infra/slack-events-sweep-schedule.tf); a self-hosted install calls it
 * from its scheduler (apps/api/src/scheduler/jobs.ts). Authenticated with
 * `SLACK_EVENTS_SWEEP_CRON_SECRET` via `createServiceAuthenticated`.
 *
 * Re-processes up to `limit` events still `received` 2 minutes after they
 * arrived, whose after-response processing was lost. Overlapping sweeps are
 * harmless: each event is claimed with `FOR UPDATE SKIP LOCKED`. 404 when
 * Slack isn't configured.
 */
export const createSlackEventsSweepRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createServiceAuthenticated("SLACK_EVENTS_SWEEP_CRON_SECRET"))
    .post(
      "/internal/integrations/slack/events/sweep",
      {
        query: sweepQuerySchema,
        response: responseSchemas({
          200: sweepResultSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "sweepSlackEvents",
          tags: ["SlackIntegrations"],
        },
      },
      async ({ query }) => {
        requireSlackSigningSecret(appContext);
        return await sweepSlackEvents(
          { limit: query.limit },
          slackEventProcessingDeps(appContext),
        );
      },
    );

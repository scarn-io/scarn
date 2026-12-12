import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { sweepInboundEvents } from "@scarn/core/integrations/inbound-events/application/sweep-inbound-events";
import { processSlackEvent } from "@scarn/core/integrations/slack-events/application/process-slack-event";
import { createServiceAuthenticated } from "./service-authenticated";
import { stdErrors } from "./task-run-route-helpers";
import { responseSchemas } from "../response-schemas";
import { slackEventProcessingDeps } from "./slack-events";
import { processGitHubEvent } from "@scarn/core/integrations/github-events/application/process-github-event";
import { githubEventProcessingDeps } from "./github-integration";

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
 * Machine-to-machine sweep of the registered inbox sources (Phase 4 and 7 of
 * `docs/plans/slack-integration.md`). AWS EventBridge calls it every minute
 * (infra/slack-events-sweep-schedule.tf); a self-hosted install calls it
 * from its scheduler (apps/api/src/scheduler/jobs.ts). Authenticated with
 * `SLACK_EVENTS_SWEEP_CRON_SECRET` via `createServiceAuthenticated`.
 *
 * Re-processes up to `limit` events still `received` 2 minutes after they
 * arrived, whose after-response processing was lost. Overlapping sweeps are
 * harmless: each event is claimed with `FOR NO KEY UPDATE SKIP LOCKED`.
 * Stored deliveries can be recovered without either provider's receive secret.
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
        return await sweepInboundEvents(
          { limit: query.limit },
          {
            inboundEventRepo: appContext.inboundEventRepo,
            timeProvider: appContext.timeProvider,
            sources: [{
              source: "github",
              process: (id) =>
                processGitHubEvent(id, githubEventProcessingDeps(appContext)),
            }, {
              source: "slack",
              process: (id) =>
                processSlackEvent(id, slackEventProcessingDeps(appContext)),
            }],
          },
        );
      },
    );

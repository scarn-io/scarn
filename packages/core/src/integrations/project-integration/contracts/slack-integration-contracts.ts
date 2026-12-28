import { z } from "zod";
import { slackProjectIntegrationSchema } from "./project-integration-contracts";

/**
 * `GET /projects/:projectId/integrations/:integrationId/slack` (Phase 3 of
 * `docs/plans/slack-integration.md`, ADR 0042).
 */

/**
 * A project automation that handles mentions: its latest version has an
 * `integrations.slack.mention` rule.
 */
export const slackMentionAutomationSchema = z.object({
  id: z.string(),
  key: z.string(),
  title: z.string().nullable(),
  enabled: z.boolean(),
});

/** The integration and the automations that handle its mentions. */
export const slackIntegrationDetailSchema = z.object({
  integration: slackProjectIntegrationSchema,
  /**
   * In key order, enabled or not. Every enabled one whose rule matches a
   * mention fires.
   */
  handlingAutomations: z.array(slackMentionAutomationSchema),
});

export type SlackMentionAutomationContract = z.infer<
  typeof slackMentionAutomationSchema
>;
export type SlackIntegrationDetail = z.infer<
  typeof slackIntegrationDetailSchema
>;

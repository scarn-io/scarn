import { z } from "zod";
import { slackProjectIntegrationSchema } from "./project-integration-contracts";

/**
 * `GET /projects/:projectId/integrations/slack/channels`, `GET` and `PATCH
 * /projects/:projectId/integrations/:integrationId/slack` (Phase 3 of
 * `docs/plans/slack-integration.md`, Phase 8 of
 * `docs/plans/slack-mention-pipelines.md`).
 */

/** A channel the picker offers: public channels, plus private ones the bot is in. */
export const slackChannelOptionSchema = z.object({
  channelId: z.string(),
  name: z.string(),
  isMember: z.boolean(),
  isPrivate: z.boolean(),
  isArchived: z.boolean(),
  /** True when another project already listens in it (decision 9). */
  mappedElsewhere: z.boolean(),
});

export const slackChannelListSchema = z.object({
  teamId: z.string(),
  channels: z.array(slackChannelOptionSchema),
});

export const listSlackChannelsQuerySchema = z.object({
  integrationId: z.string().optional(),
});

const slackChannelChoiceSchema = z.strictObject({
  channelId: z.string().trim().min(1).max(64),
  /** Join a public channel now (`conversations.join`); a failure is reported per channel. */
  join: z.boolean().optional(),
});

/** Replaces the channels: `channels` is the whole list. */
export const updateSlackIntegrationBodySchema = z.strictObject({
  channels: z.array(slackChannelChoiceSchema).max(100),
});

export type UpdateSlackIntegrationBody = z.input<
  typeof updateSlackIntegrationBodySchema
>;
export type UpdateSlackIntegrationInput = z.output<
  typeof updateSlackIntegrationBodySchema
>;

/** Why joining a channel didn't work, as Slack said, so the UI can fall back to `/invite @scarn`. */
export const slackChannelJoinSchema = z.object({
  channelId: z.string(),
  joined: z.boolean(),
  reason: z.string().nullable(),
});

/**
 * A project automation that handles mentions: its latest version has a
 * `slack.mention` rule (decision 18 of `docs/plans/slack-mention-pipelines.md`).
 */
export const slackMentionAutomationSchema = z.object({
  id: z.string(),
  key: z.string(),
  title: z.string().nullable(),
  enabled: z.boolean(),
});

/** The integration with live channel state and the automations that handle its mentions. */
export const slackIntegrationDetailSchema = z.object({
  integration: slackProjectIntegrationSchema,
  /**
   * In key order, enabled or not. A mention starts the first enabled one
   * whose rule matches; more than one enabled is an overlap (decision 20).
   */
  handlingAutomations: z.array(slackMentionAutomationSchema),
});

export const updateSlackIntegrationResultSchema =
  slackIntegrationDetailSchema.extend({
    joins: z.array(slackChannelJoinSchema),
  });

export type SlackChannelOption = z.infer<typeof slackChannelOptionSchema>;
export type SlackChannelList = z.infer<typeof slackChannelListSchema>;
export type SlackChannelJoin = z.infer<typeof slackChannelJoinSchema>;
export type SlackMentionAutomationContract = z.infer<
  typeof slackMentionAutomationSchema
>;
export type SlackIntegrationDetail = z.infer<
  typeof slackIntegrationDetailSchema
>;
export type UpdateSlackIntegrationResult = z.infer<
  typeof updateSlackIntegrationResultSchema
>;

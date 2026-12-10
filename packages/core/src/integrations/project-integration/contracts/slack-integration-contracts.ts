import { z } from "zod";
import { chatConfigLayerInputSchema } from "@scarn/core/conversations/chat-config/domain/chat-config";
import { chatConfigSchema } from "@scarn/core/conversations/chat-config/contracts/chat-defaults-contracts";
import { slackProjectIntegrationSchema } from "./project-integration-contracts";

/**
 * `GET /projects/:projectId/integrations/slack/channels`, `GET` and `PATCH
 * /projects/:projectId/integrations/:integrationId/slack` (Phase 3 of
 * `docs/plans/slack-integration.md`).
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

/**
 * Replaces the channels, the settings or both. `channels` is the whole
 * list; `settings` replaces the chat config override as a whole (an absent
 * field is "Use project default").
 */
export const updateSlackIntegrationBodySchema = z
  .strictObject({
    channels: z.array(slackChannelChoiceSchema).max(100).optional(),
    settings: chatConfigLayerInputSchema.optional(),
  })
  .refine(
    (body) => body.channels !== undefined || body.settings !== undefined,
    { message: "set channels, settings or both" },
  );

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

/** The integration with live channel state and the config a new thread would get. */
export const slackIntegrationDetailSchema = z.object({
  integration: slackProjectIntegrationSchema,
  /** The settings resolved over the project's chat defaults: what a new thread starts with. */
  effective: chatConfigSchema,
});

export const updateSlackIntegrationResultSchema =
  slackIntegrationDetailSchema.extend({
    joins: z.array(slackChannelJoinSchema),
  });

export type SlackChannelOption = z.infer<typeof slackChannelOptionSchema>;
export type SlackChannelList = z.infer<typeof slackChannelListSchema>;
export type SlackChannelJoin = z.infer<typeof slackChannelJoinSchema>;
export type SlackIntegrationDetail = z.infer<
  typeof slackIntegrationDetailSchema
>;
export type UpdateSlackIntegrationResult = z.infer<
  typeof updateSlackIntegrationResultSchema
>;

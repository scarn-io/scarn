import z from "zod";
import { uuidV7Schema, type UuidV7 } from "./uuid-v7";

const startedByUserSchema = z.object({
  userId: uuidV7Schema,
  /** `null` when unresolved. */
  username: z.string().nullable(),
});

const slackStartSchema = z.object({
  /** The sender's Slack display name; `null` when unknown. */
  senderName: z.string().nullable(),
  channelId: z.string(),
  /** The channel's name without `#`; `null` when unknown. */
  channelName: z.string().nullable(),
  /** Opens the thread in Slack. */
  permalink: z.string(),
});

export type SlackStartContract = z.infer<typeof slackStartSchema>;

/**
 * A link to a Slack thread that needs no workspace domain: the web client
 * opens `<team>`'s `<channel>` with the thread rooted at `threadTs`.
 */
export const slackThreadPermalink = (thread: {
  teamId: string;
  channelId: string;
  threadTs: string;
}): string =>
  `https://app.slack.com/client/${encodeURIComponent(thread.teamId)}/${encodeURIComponent(thread.channelId)}/thread/${encodeURIComponent(`${thread.channelId}-${thread.threadTs}`)}`;

/**
 * Who started a pipeline run or Task: a person, an automation, an
 * automation's schedule rule, a project integration (e.g. Slack, for a chat
 * with no starting user), or `system` for one with none of them (seeded
 * data, or an automation or integration since deleted).
 */
export const startedBySchema = z.discriminatedUnion("kind", [
  startedByUserSchema.extend({ kind: z.literal("user") }),
  z.object({
    kind: z.literal("automation"),
    automationId: uuidV7Schema,
    key: z.string(),
    title: z.string().nullable(),
  }),
  z.object({
    kind: z.literal("schedule"),
    automationId: uuidV7Schema,
    key: z.string(),
    title: z.string().nullable(),
    schedule: z.object({
      id: uuidV7Schema,
      /** The rule key. */
      key: z.string(),
      /** The rule was removed from the automation since. */
      removed: z.boolean(),
    }),
    /** The person who ran it with Run now; `null` when the tick fired it. */
    user: startedByUserSchema.nullable(),
  }),
  z.object({
    kind: z.literal("integration"),
    integrationId: uuidV7Schema,
    /** The integration's provider, e.g. `slack` (`project_integrations.kind`). */
    provider: z.string(),
    /** The Slack thread that started the Task; absent for other providers. */
    slack: slackStartSchema.optional(),
  }),
  z.object({ kind: z.literal("system") }),
]);

export type StartedByContract = z.infer<typeof startedBySchema>;

export type StartingAutomation = {
  id: UuidV7;
  key: string;
  title: string | null;
};

export type StartingSchedule = {
  id: UuidV7;
  key: string;
  removed: boolean;
};

export type StartingIntegration = {
  id: UuidV7;
  provider: string;
  slack?: SlackStartContract | null | undefined;
};

/**
 * The schedule (with its automation, and the person for Run now) when there
 * is one, else the person, else the integration, else the automation, else
 * `system`.
 */
export const toStartedBy = (
  starter: {
    userId: UuidV7 | null;
    automation: StartingAutomation | null;
    schedule?: StartingSchedule | null | undefined;
    integration?: StartingIntegration | null | undefined;
  },
  usernamesByUserId: ReadonlyMap<UuidV7, { username: string | null }>,
): StartedByContract => {
  const { userId, automation, schedule, integration } = starter;
  const user = userId
    ? {
        userId,
        username: usernamesByUserId.get(userId)?.username ?? null,
      }
    : null;
  if (schedule && automation) {
    return {
      kind: "schedule",
      automationId: automation.id,
      key: automation.key,
      title: automation.title,
      schedule,
      user,
    };
  }
  if (user) {
    return { kind: "user", ...user };
  }
  if (integration) {
    return {
      kind: "integration",
      integrationId: integration.id,
      provider: integration.provider,
      ...(integration.slack ? { slack: integration.slack } : {}),
    };
  }
  if (automation) {
    return {
      kind: "automation",
      automationId: automation.id,
      key: automation.key,
      title: automation.title,
    };
  }
  return { kind: "system" };
};

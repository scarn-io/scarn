import { z } from "zod";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";

export const projectIntegrationStatusValues = [
  "active",
  "paused",
  "error",
] as const;

export const projectIntegrationKindValues = [
  "github_app",
  "github_token",
  "bitbucket",
  "jira",
  "slack",
] as const;

export const projectIntegrationAuthModeValues = [
  "github_app",
  "user_credential",
] as const;

export const projectIntegrationRepoSchema = z.object({
  id: z.number().int(),
  fullName: z.string().trim().min(1),
});

export const githubIntegrationScopeSchema = z
  .object({
    repos: z.array(projectIntegrationRepoSchema).min(1),
  })
  .strict();

export const bitbucketIntegrationRepoSchema = z
  .object({
    workspace: z.string().trim().min(1),
    slug: z.string().trim().min(1),
    fullName: z.string().trim().min(1),
  })
  .strict();

export const bitbucketIntegrationScopeSchema = z
  .object({
    repos: z.array(bitbucketIntegrationRepoSchema).min(1),
  })
  .strict();

export const jiraIntegrationScopeSchema = z
  .object({
    baseUrl: z.url(),
    projectKeys: z.array(z.string().min(1)).min(1),
  })
  .strict();

const sharedProjectIntegrationSchema = z.object({
  id: uuidV7Schema,
  projectId: uuidV7Schema,
  status: z.enum(projectIntegrationStatusValues),
  lastError: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const projectIntegrationBaseSchema = sharedProjectIntegrationSchema.extend({
  category: z.literal("issue_tracker"),
  lastSyncedAt: z.iso.datetime().nullable(),
  firstSyncHorizonDays: z.number().int().nonnegative().nullable(),
});

export const githubAppProjectIntegrationSchema =
  projectIntegrationBaseSchema.extend({
    kind: z.literal("github_app"),
    platform: z.literal("github"),
    authMode: z.literal("github_app"),
    installationId: z.string().min(1),
    externalScope: githubIntegrationScopeSchema,
    /**
     * What the installation lets runs do with repo contents: the
     * Repository → Contents level GitHub has granted the App (`none` until an
     * owner approves it), and the GitHub page where an owner reviews the
     * installation's permissions. Null when the response didn't look it up.
     */
    repoAccess: z
      .object({
        contents: z.enum(["none", "read", "write"]),
        installationSettingsUrl: z.url(),
      })
      .nullable(),
  });

export const githubTokenProjectIntegrationSchema =
  projectIntegrationBaseSchema.extend({
    kind: z.literal("github_token"),
    platform: z.literal("github"),
    authMode: z.literal("user_credential"),
    externalScope: githubIntegrationScopeSchema,
  });

export const bitbucketProjectIntegrationSchema =
  projectIntegrationBaseSchema.extend({
    kind: z.literal("bitbucket"),
    platform: z.literal("bitbucket"),
    authMode: z.literal("user_credential"),
    externalScope: bitbucketIntegrationScopeSchema,
  });

export const jiraProjectIntegrationSchema = projectIntegrationBaseSchema.extend(
  {
    kind: z.literal("jira"),
    platform: z.literal("jira"),
    authMode: z.literal("user_credential"),
    externalScope: jiraIntegrationScopeSchema,
  },
);

export const issueTrackerProjectIntegrationSchema = z.discriminatedUnion(
  "kind",
  [
    githubAppProjectIntegrationSchema,
    githubTokenProjectIntegrationSchema,
    bitbucketProjectIntegrationSchema,
    jiraProjectIntegrationSchema,
  ],
);

/**
 * A channel the integration listens in. `isMember`, `isPrivate` and
 * `isArchived` are what Slack said when it was last asked; `null` when this
 * response didn't ask (the integration list doesn't call Slack).
 */
export const slackChannelSchema = z.object({
  channelId: z.string(),
  name: z.string(),
  isMember: z.boolean().nullable(),
  isPrivate: z.boolean().nullable(),
  isArchived: z.boolean().nullable(),
});

/**
 * The setup checklist (decision 8 of `docs/plans/slack-integration.md`),
 * each step from real state. `null` is "not known": the step needs the
 * installation or a Slack call to answer.
 */
export const slackIntegrationSetupSchema = z.object({
  installed: z.boolean(),
  channelsChosen: z.boolean(),
  botInChannels: z.boolean().nullable(),
  firstMentionAccepted: z.boolean().nullable(),
});

/** A Slack integration as the API returns it: never its token. */
export const slackProjectIntegrationSchema =
  sharedProjectIntegrationSchema.extend({
    kind: z.literal("slack"),
    category: z.literal("chat"),
    teamId: z.string(),
    teamName: z.string().nullable(),
    channels: z.array(slackChannelSchema),
    setup: slackIntegrationSetupSchema,
  });

export const projectIntegrationSchema = z.discriminatedUnion("kind", [
  githubAppProjectIntegrationSchema,
  githubTokenProjectIntegrationSchema,
  bitbucketProjectIntegrationSchema,
  jiraProjectIntegrationSchema,
  slackProjectIntegrationSchema,
]);

const firstSyncHorizonDaysInputSchema = z
  .number()
  .int()
  .nonnegative()
  .optional();

export const createProjectIntegrationInputSchema = z.discriminatedUnion(
  "kind",
  [
    z
      .object({
        kind: z.literal("github_app"),
        installationId: z.string().min(1),
        externalScope: githubIntegrationScopeSchema,
        firstSyncHorizonDays: firstSyncHorizonDaysInputSchema,
      })
      .strict(),
    z
      .object({
        kind: z.literal("github_token"),
        externalScope: githubIntegrationScopeSchema,
        firstSyncHorizonDays: firstSyncHorizonDaysInputSchema,
      })
      .strict(),
    z
      .object({
        kind: z.literal("bitbucket"),
        externalScope: bitbucketIntegrationScopeSchema,
        firstSyncHorizonDays: firstSyncHorizonDaysInputSchema,
      })
      .strict(),
    z
      .object({
        kind: z.literal("jira"),
        externalScope: jiraIntegrationScopeSchema,
        firstSyncHorizonDays: firstSyncHorizonDaysInputSchema,
      })
      .strict(),
  ],
);

export type ProjectIntegrationContract = z.infer<
  typeof projectIntegrationSchema
>;
export type GitHubAppProjectIntegrationContract = z.infer<
  typeof githubAppProjectIntegrationSchema
>;
export type GitHubTokenProjectIntegrationContract = z.infer<
  typeof githubTokenProjectIntegrationSchema
>;
export type BitbucketProjectIntegrationContract = z.infer<
  typeof bitbucketProjectIntegrationSchema
>;
export type BitbucketIntegrationScopeContract = z.infer<
  typeof bitbucketIntegrationScopeSchema
>;
export type JiraProjectIntegrationContract = z.infer<
  typeof jiraProjectIntegrationSchema
>;
export type IssueTrackerProjectIntegrationContract = z.infer<
  typeof issueTrackerProjectIntegrationSchema
>;
export type SlackProjectIntegrationContract = z.infer<
  typeof slackProjectIntegrationSchema
>;
export type GitHubIntegrationScopeContract = z.infer<
  typeof githubIntegrationScopeSchema
>;
export type JiraIntegrationScopeContract = z.infer<
  typeof jiraIntegrationScopeSchema
>;
export type CreateProjectIntegrationRouteInput = z.input<
  typeof createProjectIntegrationInputSchema
>;

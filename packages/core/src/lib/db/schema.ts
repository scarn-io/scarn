/* eslint-disable max-lines */
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  customType,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const workItemPlatformEnum = pgEnum("work_item_platform", [
  "jira",
  "github",
  "bitbucket",
  "linear",
  "scarn",
  "custom",
]);

// `code` added for the flat-pipeline-SDK's code-step kind (a plain function
// instead of an LLM prompt — see `step_definitions.entrypoint_json` below).
// `built_in` stays dormant, reserved for a future first-party/
// shipped-by-Scarn meaning.
export const stepDefinitionKindEnum = pgEnum("step_definition_kind", [
  "built_in",
  "user_defined",
  "code",
  "mcp_tool",
]);

// `private` (default) restricts reads/writes to project members, exactly as
// today. `public` grants read-only access to any actor, including one with
// no session at all — see `assertProjectPermission`. There is no HTTP route
// that sets this to `public`; it is only ever set by internal tooling (e.g.
// the demo-project seed script).
export const projectVisibilityEnum = pgEnum("project_visibility", [
  "private",
  "public",
]);

// When a run's log is archived; see `tasks/task/domain/log-archive.ts`.
export const logArchiveEnum = pgEnum("log_archive", ["always", "on-failure"]);

export const stepDefinitionStatusEnum = pgEnum("step_definition_status", [
  "draft",
  "active",
  "archived",
]);

// A pipeline graph or automation version: `draft` was saved by a builder
// session and never runs; `active` is live (ADR 0029).
export const versionStatusEnum = pgEnum("version_status", ["draft", "active"]);

export const taskLogStreamEnum = pgEnum("task_log_stream", [
  "worker",
  "ai-server",
  "conversation",
]);

export const taskLogLevelEnum = pgEnum("task_log_level", [
  "debug",
  "info",
  "warn",
  "error",
]);

export const pipelineRunStatusEnum = pgEnum("pipeline_run_status", [
  "active",
  "waiting",
  "succeeded",
  "failed",
  "cancelled",
]);

/** What started a run attempt (ADR 0044). */
export const pipelineRunAttemptKindEnum = pgEnum("pipeline_run_attempt_kind", [
  "start",
  "rerun",
  "steer",
  "overrule",
  "rerun_failed",
]);

export const nodeVisitKindEnum = pgEnum("node_visit_kind", [
  "step",
  "wait",
  "succeed",
  "fail",
]);

export const nodeVisitStatusEnum = pgEnum("node_visit_status", [
  "active",
  "waiting",
  "succeeded",
  "failed",
  "cancelled",
  "superseded",
]);

export const nodeVisitQuestionStatusEnum = pgEnum(
  "node_visit_question_status",
  ["open", "answered", "not_needed"],
);

export const laneGroupStatusEnum = pgEnum("lane_group_status", [
  "open",
  "merged",
  "failed",
]);

export const laneGroupKindEnum = pgEnum("lane_group_kind", ["each", "all"]);

export const laneOriginEnum = pgEnum("lane_origin", ["split", "merge"]);

export const laneStatusEnum = pgEnum("lane_status", [
  "pending",
  "active",
  "arrived",
  "ended",
  "failed",
  "cancelled",
]);

// `pending` is unused by the engine today; `TaskRunEntity` does not model it.
// `yielded`: the agent ended its turn and handed the conversation to a person
// (its final message is a `conversation_messages` row). It is terminal for the
// row; the reply starts the Task's next TaskRun, the continuation.
export const taskStatusEnum = pgEnum("task_status", [
  "pending",
  "queued",
  "running",
  "succeeded",
  "failed",
  "timeout",
  "abandoned",
  "cancelled",
  "skipped",
  "yielded",
]);

export const taskKindEnum = pgEnum("task_kind", ["agent", "code", "mcp_tool"]);

/** A Task's own status, separate from its runs' `task_status`. */
export const taskLifecycleStatusEnum = pgEnum("task_lifecycle_status", [
  "waiting_for_concurrency_slot",
  "waiting_for_work",
  "waiting_for_turn",
  "queued",
  "running",
  "waiting_for_person",
  "succeeded",
  "failed",
  "cancelled",
]);

export const conversationStatusEnum = pgEnum("conversation_status", [
  "working",
  "queued",
  "idle",
]);

export const conversationMessageAuthorKindEnum = pgEnum(
  "conversation_message_author_kind",
  ["agent", "person", "system"],
);

export const agentSessionStatusEnum = pgEnum("agent_session_status", [
  "running",
  "ended",
  "failed",
]);

export const workItemStateEnum = pgEnum("work_item_state", ["open", "closed"]);

export const automationScopeEnum = pgEnum("automation_scope", [
  "workItem",
  "project",
]);

export const workItemCloseReasonEnum = pgEnum("work_item_close_reason", [
  "completed",
  "out_of_scope",
  "superseded",
]);

export const userNotificationKindEnum = pgEnum("user_notification_kind", [
  "feedback_request",
  "status_update",
  "blocked",
  "result_ready",
  "warning",
]);

export const notificationAudienceEnum = pgEnum("notification_audience", [
  "assignee",
  "reporter",
  "project_admins",
  "specific_users",
]);

export const notificationPriorityEnum = pgEnum("notification_priority", [
  "low",
  "normal",
  "high",
  "urgent",
]);

export const notificationSourceEnum = pgEnum("notification_source", [
  "agent",
  "system",
  "user",
]);

export const userNotificationStatusEnum = pgEnum("user_notification_status", [
  "pending",
  "delivered",
  "partially_delivered",
  "suppressed",
  "failed",
]);

export const notificationChannelEnum = pgEnum("notification_channel", [
  "in_app",
  "work_item_platform_comment",
]);

export const notificationDeliveryStatusEnum = pgEnum(
  "notification_delivery_status",
  ["pending", "sent", "failed", "suppressed"],
);

export const outboxMessageStatusEnum = pgEnum("outbox_message_status", [
  "pending",
  "sending",
  "sent",
  "failed",
  "cancelled",
]);

export const concurrencyGroupKindEnum = pgEnum("concurrency_group_kind", [
  "event_rule",
  "step",
  "schedule",
  "named",
  "chat",
]);

export const concurrencyGroupPerEnum = pgEnum("concurrency_group_per", [
  "workItem",
  "project",
]);

export const setupKindEnum = pgEnum("setup_kind", ["library", "custom"]);

export const setupStateEnum = pgEnum("setup_state", [
  "active",
  "graduating",
  "graduated",
]);

export const setupDefinitionKindEnum = pgEnum("setup_definition_kind", [
  "step",
  "pipeline",
  "automation",
]);

export const appSchema = pgSchema("app");

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

const createdAtColumn = () =>
  timestamp("created_at", { withTimezone: true }).defaultNow().notNull();

const updatedAtColumn = () =>
  timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull();

/**
 * Where a step, pipeline or automation version came from: `push`, `builder`
 * or `library:<publisher>/<key>@<version>` (see `VersionOrigin`), who made
 * it (no FK, as with `created_by_user_id` elsewhere) and, for a push, the
 * git commit and branch the CLI read.
 */
const versionOriginColumns = () => ({
  origin: text("origin").notNull().default("push"),
  createdByUserId: uuid("created_by_user_id"),
  gitCommit: text("git_commit"),
  gitBranch: text("git_branch"),
});

export const projects = appSchema.table(
  "projects",
  {
    id: uuid("id").primaryKey(),
    name: text("name").notNull(),
    // URL slug, unique within the owning org. Derived from `name` at creation
    // (slugify + de-dup within org). Powers pretty URLs `/{username}/{slug}`.
    slug: text("slug").notNull(),
    description: text("description"),
    gitUrl: text("git_url").notNull(),
    createdByUserId: uuid("created_by_user_id").notNull(),
    // Owning organization (tenancy/billing boundary). References
    // `identity.organization.id` by uuid value WITHOUT a cross-schema FK, the
    // same convention used for `created_by_user_id` -> `identity.user`.
    // NOT NULL now that existing rows have been backfilled and `createProject`
    // always resolves the owning org before insert.
    orgId: uuid("org_id").notNull(),
    visibility: projectVisibilityEnum("visibility")
      .notNull()
      .default("private"),
    // The project's chat defaults, a partial chat config layer; null means
    // every field is built in. See `chat-config-stored.ts`.
    chatDefaultsJson: jsonb("chat_defaults_json"),
    // Version of the row's JSON columns. Defaults to 1 so the many places
    // that insert a bare project row don't have to name it.
    schemaVersion: integer("schema_version").notNull().default(1),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    check("projects_schema_version_check", sql`${table.schemaVersion} >= 1`),
    index("projects_created_by_user_id_idx").on(table.createdByUserId),
    index("projects_org_id_idx").on(table.orgId),
    uniqueIndex("projects_org_id_slug_unique").on(table.orgId, table.slug),
  ],
);

export const projectMemberships = appSchema.table(
  "project_memberships",
  {
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    userId: uuid("user_id").notNull(),
    role: text("role").notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex("project_memberships_project_user_unique").on(
      table.projectId,
      table.userId,
    ),
    index("project_memberships_project_id_idx").on(table.projectId),
    index("project_memberships_user_id_idx").on(table.userId),
  ],
);

export const workItems = appSchema.table(
  "work_items",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    platform: workItemPlatformEnum("platform").notNull(),
    platformId: text("platform_id"),
    platformKey: text("platform_key").notNull(),
    url: text("url"),
    title: text("title").notNull(),
    description: text("description"),
    // Goes up on every description write (person, sync or agent) so an
    // agent's write can be refused when someone wrote it since it read it.
    descriptionVersion: integer("description_version").notNull().default(1),
    sourceCreatedAt: timestamp("source_created_at", { withTimezone: true }),
    sourceUpdatedAt: timestamp("source_updated_at", { withTimezone: true }),
    fields: jsonb("fields").notNull().default({}),
    labels: text("labels")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // Creating user (authenticated actor). Nullable because synced/legacy rows
    // may not have one. References `identity.user.id` by uuid value WITHOUT a
    // cross-schema FK, matching `work_item_comments.author_user_id` and
    // `projects.created_by_user_id`.
    createdByUserId: uuid("created_by_user_id"),
    // The project member responsible for the item; null when unassigned.
    // Same no-FK convention as `created_by_user_id`. Sync never sets it.
    assigneeUserId: uuid("assignee_user_id"),
    // Self-referential parent link for the child/parent work-item hierarchy.
    // `onDelete: "set null"` orphans/promotes children rather than
    // cascade-deleting them when their parent is deleted.
    parentWorkItemId: uuid("parent_work_item_id").references(
      (): AnyPgColumn => workItems.id,
      { onDelete: "set null" },
    ),
    state: workItemStateEnum("state").notNull().default("open"),
    // Set together when the item closes and cleared when it reopens. A sync
    // close is `completed` with no resolution and no closer.
    closeReason: workItemCloseReasonEnum("close_reason"),
    resolution: text("resolution"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedByUserId: uuid("closed_by_user_id"),
    closedByTaskId: uuid("closed_by_task_id").references(
      (): AnyPgColumn => tasks.id,
      { onDelete: "set null" },
    ),
    // The agent Task that created this work item (D-15); null for
    // human-created or synced items.
    spawnedByTaskId: uuid("spawned_by_task_id").references(
      (): AnyPgColumn => tasks.id,
      { onDelete: "set null" },
    ),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex("work_items_project_platform_platform_key_unique").on(
      table.projectId,
      table.platform,
      table.platformKey,
    ),
    index("work_items_project_id_idx").on(table.projectId),
    index("work_items_platform_key_idx").on(table.platformKey),
    // Serves `maxSourceUpdatedAt`, a code step's import cursor: a
    // `platform_key LIKE 'prefix%'` range scan under one project and
    // platform, index-only. `text_pattern_ops` lets a prefix `LIKE` use the
    // index whatever the database collation.
    index("work_items_project_platform_key_prefix_idx").on(
      table.projectId,
      table.platform,
      table.platformKey.op("text_pattern_ops"),
      table.sourceUpdatedAt,
    ),
    index("work_items_parent_work_item_id_idx").on(table.parentWorkItemId),
    index("work_items_project_state_idx").on(table.projectId, table.state),
    index("work_items_spawned_by_task_id_idx").on(table.spawnedByTaskId),
    index("work_items_labels_idx").using("gin", table.labels),
    check(
      "work_items_closure_matches_state_check",
      sql`(${table.state} = 'closed' and ${table.closeReason} is not null and ${table.closedAt} is not null) or (${table.state} = 'open' and ${table.closeReason} is null and ${table.resolution} is null and ${table.closedAt} is null and ${table.closedByUserId} is null and ${table.closedByTaskId} is null)`,
    ),
    // Serves both halves of the work item listing: the default
    // `ORDER BY coalesce(source_updated_at, updated_at) DESC` on every page
    // load, and the `updated` filter's range scan. The expression must stay
    // character-identical to `EFFECTIVE_UPDATED_AT` in
    // `work-item-listing-query.ts` or the planner will not match it.
    index("work_items_project_source_updated_idx").on(
      table.projectId,
      sql`coalesce("source_updated_at", "updated_at") desc`,
    ),
    // Serves the `created` sort axis's `ORDER BY created_at desc` (decision 9,
    // `docs/plans/work-item-sort.md`). Generated as a migration but
    // deliberately not yet applied to any database — decision 10 requires
    // proving the planner actually uses it against a realistic seed first;
    // see that plan's Phase 1 section and this repo's follow-up notes.
    index("work_items_project_created_idx").on(
      table.projectId,
      sql`"created_at" desc`,
    ),
  ],
);

export const workItemBlocks = appSchema.table(
  "work_item_blocks",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    // The item that cannot proceed until the blocker is resolved.
    blockedWorkItemId: uuid("blocked_work_item_id")
      .references(() => workItems.id, { onDelete: "cascade" })
      .notNull(),
    // The item that must be resolved first.
    blockingWorkItemId: uuid("blocking_work_item_id")
      .references(() => workItems.id, { onDelete: "cascade" })
      .notNull(),
    createdByUserId: uuid("created_by_user_id"),
    createdAt: createdAtColumn(),
  },
  (table) => [
    uniqueIndex("work_item_blocks_pair_unique").on(
      table.blockedWorkItemId,
      table.blockingWorkItemId,
    ),
    index("work_item_blocks_blocked_idx").on(table.blockedWorkItemId),
    index("work_item_blocks_blocking_idx").on(table.blockingWorkItemId),
  ],
);

export const workItemActivityKindEnum = pgEnum("work_item_activity_kind", [
  "automation",
]);

/**
 * One line of a work item's activity: something the system did about the
 * item (today only what an automation started, skipped or failed to start).
 */
export const workItemActivity = appSchema.table(
  "work_item_activity",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    workItemId: uuid("work_item_id")
      .references(() => workItems.id, { onDelete: "cascade" })
      .notNull(),
    kind: workItemActivityKindEnum("kind").notNull(),
    message: text("message").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("work_item_activity_work_item_idx").on(
      table.workItemId,
      table.createdAt,
    ),
  ],
);

export const githubRelationshipRefKindEnum = pgEnum(
  "github_relationship_ref_kind",
  ["parent", "blocked_by"],
);

export const githubRelationshipPendingRefs = appSchema.table(
  "github_relationship_pending_refs",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    // The work item that HOLDS the unresolved reference (the child, for a
    // "parent" row; the blocked item, for a "blocked_by" row).
    workItemId: uuid("work_item_id")
      .references(() => workItems.id, { onDelete: "cascade" })
      .notNull(),
    kind: githubRelationshipRefKindEnum("kind").notNull(),
    // Raw target platform key, e.g. "owner/repo#128" — same format as
    // `workItems.platformKey`, resolved the same way via
    // `loadManyByPlatformIdentities`.
    targetPlatformKey: text("target_platform_key").notNull(),
    discoveredAt: createdAtColumn(),
  },
  (table) => [
    uniqueIndex("github_relationship_pending_refs_unique").on(
      table.workItemId,
      table.kind,
      table.targetPlatformKey,
    ),
    index("github_relationship_pending_refs_project_id_idx").on(
      table.projectId,
    ),
  ],
);

// Distinguishes a comment authored by a project member from one promoted
// from an agent-drafted `comment_draft` notification (see
// `docs/plans/agent-drafted-comment-approval.md`) — `authorUserId` is only
// null for `agent` rows, see `workItemComments.authorUserId` below.
export const workItemCommentAuthorKindEnum = pgEnum(
  "work_item_comment_author_kind",
  ["user", "agent"],
);

export const workItemComments = appSchema.table(
  "work_item_comments",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    workItemId: uuid("work_item_id")
      .references(() => workItems.id, { onDelete: "cascade" })
      .notNull(),
    // Nullable: null iff `authorKind` is `agent` (a promoted comment_draft
    // has no project-member author).
    authorUserId: uuid("author_user_id"),
    authorKind: workItemCommentAuthorKindEnum("author_kind")
      .notNull()
      .default("user"),
    // Set only on `agent`-authored rows: the agent session that drafted the
    // originating notification, copied from `userNotifications.agentSessionId`.
    // `agentSessions` is declared later in this file, hence the function form.
    agentSessionId: uuid("agent_session_id").references(
      (): AnyPgColumn => agentSessions.id,
      { onDelete: "set null" },
    ),
    // Traceability back to the `comment_draft` notification this comment was
    // promoted from, once approved. `userNotifications` is declared later in
    // this file, so the function form defers resolution.
    sourceNotificationId: uuid("source_notification_id").references(
      (): AnyPgColumn => userNotifications.id,
      { onDelete: "set null" },
    ),
    // GitHub's comment id/`html_url` once posted, mirroring
    // `notificationDeliveries.externalId`/`externalUrl`.
    externalCommentId: text("external_comment_id"),
    externalCommentUrl: text("external_comment_url"),
    // Set only on `agent` rows an agent Task posted itself; its name is
    // resolved at read time. `tasks` is declared later in this file.
    authoredByTaskId: uuid("authored_by_task_id").references(
      (): AnyPgColumn => tasks.id,
      { onDelete: "set null" },
    ),
    // A reply's top-level parent on the same work item; null for top-level
    // comments. Replies are one level deep.
    parentCommentId: uuid("parent_comment_id").references(
      (): AnyPgColumn => workItemComments.id,
      { onDelete: "cascade" },
    ),
    body: text("body").notNull(),
    isPinned: boolean("is_pinned").notNull().default(false),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index("work_item_comments_work_item_id_idx").on(table.workItemId),
    index("work_item_comments_work_item_page_idx").on(
      table.workItemId,
      table.isPinned.desc(),
      table.createdAt.desc(),
      table.id.desc(),
    ),
    index("work_item_comments_project_id_idx").on(table.projectId),
    index("work_item_comments_parent_comment_id_idx").on(table.parentCommentId),
    index("work_item_comments_work_item_pinned_idx")
      .on(table.workItemId)
      .where(sql`${table.isPinned}`),
  ],
);

export const workItemProjectionFingerprints = appSchema.table(
  "work_item_projection_fingerprints",
  {
    workItemId: uuid("work_item_id")
      .references(() => workItems.id, { onDelete: "cascade" })
      .notNull(),
    specId: text("spec_id").notNull(),
    fingerprint: text("fingerprint").notNull(),
    canonicalContent: text("canonical_content").notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex("work_item_projection_fingerprints_work_item_spec_unique").on(
      table.workItemId,
      table.specId,
    ),
  ],
);

/**
 * Immutable, per-project-deduplicated overrides a step definition or Task
 * runs with on top of the repo's own config (D2, D6, D7). `schema_version` is
 * the version of the JSON columns' shape; `content_hash` is the sha256 of
 * their canonical JSON in the current version's shape.
 */
export const taskExecutionConfigs = appSchema.table(
  "task_execution_configs",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    schemaVersion: integer("schema_version").notNull(),
    contentHash: text("content_hash").notNull(),
    environmentJson: jsonb("environment_json"),
    gitJson: jsonb("git_json"),
    mcpJson: jsonb("mcp_json"),
    healthChecksJson: jsonb("health_checks_json"),
    createdAt: createdAtColumn(),
  },
  (table) => [
    uniqueIndex("task_execution_configs_project_content_hash_unique").on(
      table.projectId,
      table.contentHash,
    ),
    index("task_execution_configs_project_id_idx").on(table.projectId),
    check(
      "task_execution_configs_schema_version_check",
      sql`${table.schemaVersion} >= 1`,
    ),
  ],
);

/**
 * A setup: the definitions one library entry install (`library`) or one
 * builder session's Save (`custom`) owns, managed together (ADR 0030,
 * setups-and-library decision 15). `key` is the base key, unique per
 * project among live setups; uninstall sets `archived_at`. `options_json`
 * holds a library setup's member options, read through
 * `setup-options-stored.ts`; Customize clears it and `version_spec`, and
 * keeps `entry_ref` as "forked from".
 */
export const setups = appSchema.table(
  "setups",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    kind: setupKindEnum("kind").notNull(),
    key: text("key").notNull(),
    // `<publisher>/<entry>`, e.g. `scarn/jira-import`.
    entryRef: text("entry_ref"),
    versionSpec: text("version_spec"),
    resolvedVersion: text("resolved_version"),
    optionsJson: jsonb("options_json"),
    // Version of `options_json`'s shape; see `setup-options-stored.ts`.
    schemaVersion: integer("schema_version").notNull(),
    // The builder session (designer chat) whose Save last wrote the setup.
    conversationId: uuid("conversation_id").references(
      (): AnyPgColumn => conversations.id,
      { onDelete: "set null" },
    ),
    state: setupStateEnum("state").notNull().default("active"),
    createdByUserId: uuid("created_by_user_id"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex("setups_project_key_live_unique")
      .on(table.projectId, table.key)
      .where(sql`${table.archivedAt} IS NULL`),
    index("setups_project_id_idx").on(table.projectId),
    index("setups_conversation_id_idx").on(table.conversationId),
    check("setups_schema_version_check", sql`${table.schemaVersion} >= 1`),
  ],
);

/**
 * Every key a setup has owned. `owned_until` is set when a push takes the
 * key over, so the history survives graduation. `project_id` is copied from
 * the setup so "who owns key X in project P" needs no join.
 */
export const setupKeys = appSchema.table(
  "setup_keys",
  {
    setupId: uuid("setup_id")
      .references(() => setups.id, { onDelete: "cascade" })
      .notNull(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    definitionKind: setupDefinitionKindEnum("definition_kind").notNull(),
    key: text("key").notNull(),
    ownedSince: timestamp("owned_since", { withTimezone: true })
      .defaultNow()
      .notNull(),
    ownedUntil: timestamp("owned_until", { withTimezone: true }),
  },
  (table) => [
    primaryKey({
      columns: [table.setupId, table.definitionKind, table.key],
    }),
    index("setup_keys_project_kind_key_owned_idx")
      .on(table.projectId, table.definitionKind, table.key)
      .where(sql`${table.ownedUntil} IS NULL`),
  ],
);

export const stepDefinitions = appSchema.table(
  "step_definitions",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    prompt: text("prompt"),
    version: integer("version").notNull(),
    kind: stepDefinitionKindEnum("kind").notNull(),
    // `{sourceFile}` for a `kind: "code"` step only — see
    // `StepDefinitionEntity`'s kind-specific constructor validation.
    entrypointJson: jsonb("entrypoint_json"),
    // `{ server, tool, argsTemplate, toolSchemas }` for a `kind: "mcp_tool"`
    // step only.
    toolCallJson: jsonb("tool_call_json"),
    inputSchemaJson: jsonb("input_schema_json").notNull(),
    // Null: a conversation step (agent steps only), whose result is
    // `{ conversationId, summary }`.
    resultSchemaJson: jsonb("result_schema_json"),
    // The error names the step declares, which `retry.on`/`catch.on` in a
    // pipeline document are checked against.
    errorsJson: jsonb("errors_json").notNull().default([]),
    // The `retry` list a standalone Task of this step copies onto its
    // `retry_json`; the same shape as a pipeline node's `retry`.
    retryJson: jsonb("retry_json").notNull().default([]),
    // The grants (`Grant[]`) a Task of this step copies onto
    // `tasks.grants_json`, plus `read` on `self`.
    grantsJson: jsonb("grants_json").notNull().default([]),
    // The step's `turns.max`: how many times its Task may hand over and
    // pause. Null for default mode, where a hand-over ends the Task.
    maxTurns: integer("max_turns"),
    // `{ max, waiting }`: at most `max` live Tasks of this step per work
    // item, up to `waiting` more in `waiting_for_concurrency_slot`; null for
    // no limit.
    concurrencyJson: jsonb("concurrency_json"),
    // The keys (`string[]`) of the named concurrency groups every Task of
    // this version joins, besides the step's own group.
    concurrencyGroupsJson: jsonb("concurrency_groups_json")
      .notNull()
      .default([]),
    // `on-failure` (code steps only): a succeeded run no person started
    // keeps no log. Copied onto `tasks.log_archive`.
    logArchive: logArchiveEnum("log_archive").notNull().default("always"),
    // Whether a Task of this step may ask a person for more grants.
    grantRequests: boolean("grant_requests").notNull().default(false),
    // The step's `saveOutputs` rules (`{ from, to }[]`): outputs a succeeded
    // run copies into the project's Files.
    saveOutputsJson: jsonb("save_outputs_json").notNull().default([]),
    // Version of the row's JSON columns; see `step-definition-stored.ts`.
    schemaVersion: integer("schema_version").notNull(),
    taskExecutionConfigId: uuid("task_execution_config_id").references(
      () => taskExecutionConfigs.id,
      { onDelete: "restrict" },
    ),
    status: stepDefinitionStatusEnum("status").notNull(),
    // The designer chat (conversation) that saved this version as a builder
    // draft, kept once Save makes it active; null for a hand-authored step
    // (ADR 0029). Deleting the chat deletes its drafts first; this only
    // clears it on the active ones.
    builderSessionId: uuid("builder_session_id").references(
      (): AnyPgColumn => conversations.id,
      { onDelete: "set null" },
    ),
    // The active version a builder draft edits; null when it creates the key
    // (ADR 0029 decision 4). Save checks it is still the active one.
    baseVersion: integer("base_version"),
    savedByTaskRunId: uuid("saved_by_task_run_id").references(
      (): AnyPgColumn => taskRuns.id,
      { onDelete: "set null" },
    ),
    ...versionOriginColumns(),
    // The setup that owns this version's key; null means git-owned.
    setupId: uuid("setup_id").references(() => setups.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index("step_definitions_setup_id_idx").on(table.setupId),
    uniqueIndex("step_definitions_project_key_version_unique").on(
      table.projectId,
      table.key,
      table.version,
    ),
    index("step_definitions_project_id_idx").on(table.projectId),
    index("step_definitions_project_key_idx").on(table.projectId, table.key),
    index("step_definitions_task_execution_config_id_idx").on(
      table.taskExecutionConfigId,
    ),
    index("step_definitions_builder_session_id_idx").on(table.builderSessionId),
    index("step_definitions_saved_by_task_run_id_idx").on(
      table.savedByTaskRunId,
    ),
    check(
      "step_definitions_schema_version_check",
      sql`${table.schemaVersion} >= 1`,
    ),
  ],
);

/**
 * A project's named environments. Deleting is soft (`deleted_at`); a deleted
 * name can be published again and keeps its row, so version numbers carry on.
 */
export const environments = appSchema.table(
  "environments",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    name: text("name").notNull(),
    latestVersion: integer("latest_version").notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex("environments_project_name_unique").on(
      table.projectId,
      table.name,
    ),
  ],
);

/**
 * Immutable versions of a named environment. `schema_version` is the version
 * of `content_json`'s shape; `content_hash` is the sha256 of its canonical
 * JSON in the current version's shape.
 */
export const environmentVersions = appSchema.table(
  "environment_versions",
  {
    id: uuid("id").primaryKey(),
    environmentId: uuid("environment_id")
      .references(() => environments.id, { onDelete: "cascade" })
      .notNull(),
    version: integer("version").notNull(),
    schemaVersion: integer("schema_version").notNull(),
    contentJson: jsonb("content_json").notNull(),
    contentHash: text("content_hash").notNull(),
    createdByUserId: uuid("created_by_user_id").notNull(),
    createdAt: createdAtColumn(),
  },
  (table) => [
    uniqueIndex("environment_versions_environment_version_unique").on(
      table.environmentId,
      table.version,
    ),
    check(
      "environment_versions_schema_version_check",
      sql`${table.schemaVersion} >= 1`,
    ),
  ],
);

// --- Pipeline definitions: a pipeline is a series of immutable versions,
// each one validated JSON document pinned to specific step versions.

export const pipelineGraphs = appSchema.table(
  "pipeline_graphs",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    currentVersionId: uuid("current_version_id"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    // The setup that owns this pipeline; null means git-owned.
    setupId: uuid("setup_id").references(() => setups.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index("pipeline_graphs_setup_id_idx").on(table.setupId),
    uniqueIndex("pipeline_graphs_project_key_unique")
      .on(table.projectId, table.key)
      .where(sql`${table.archivedAt} IS NULL`),
    index("pipeline_graphs_project_id_idx").on(table.projectId),
    index("pipeline_graphs_project_active_idx")
      .on(table.projectId)
      .where(sql`${table.archivedAt} IS NULL`),
  ],
);

export const pipelineGraphVersions = appSchema.table(
  "pipeline_graph_versions",
  {
    id: uuid("id").primaryKey(),
    pipelineGraphId: uuid("pipeline_graph_id")
      .references(() => pipelineGraphs.id, { onDelete: "cascade" })
      .notNull(),
    version: integer("version").notNull(),
    definitionJson: jsonb("definition_json").notNull(),
    schemaVersion: integer("schema_version").notNull(),
    // sha256 of the canonical document plus the pinned step versions.
    contentHash: text("content_hash").notNull(),
    status: versionStatusEnum("status").notNull().default("active"),
    // The designer chat (conversation) that saved this draft, kept once Save
    // makes it active; null for a version published any other way (ADR
    // 0029). Deleting the chat deletes its drafts first; this only clears it
    // on the active ones.
    builderSessionId: uuid("builder_session_id").references(
      (): AnyPgColumn => conversations.id,
      { onDelete: "set null" },
    ),
    // The active version a builder draft edits; null when it creates the key
    // (ADR 0029 decision 4). Save checks it is still the active one.
    baseVersion: integer("base_version"),
    savedByTaskRunId: uuid("saved_by_task_run_id").references(
      (): AnyPgColumn => taskRuns.id,
      { onDelete: "set null" },
    ),
    ...versionOriginColumns(),
    createdAt: createdAtColumn(),
  },
  (table) => [
    uniqueIndex("pipeline_graph_versions_graph_version_unique").on(
      table.pipelineGraphId,
      table.version,
    ),
    index("pipeline_graph_versions_graph_id_idx").on(table.pipelineGraphId),
    index("pipeline_graph_versions_builder_session_id_idx").on(
      table.builderSessionId,
    ),
    index("pipeline_graph_versions_saved_by_task_run_id_idx").on(
      table.savedByTaskRunId,
    ),
    check(
      "pipeline_graph_versions_schema_version_check",
      sql`${table.schemaVersion} >= 1`,
    ),
  ],
);

/**
 * A builder session's drafts (ADR 0029 decision 21): each save of a bundle
 * that changed what the session holds, numbered from 1 per session. A
 * draft is the bundle as references to the versions it saved or reused,
 * each with the `base` it was drafted on; its steps are in
 * `builder_draft_steps`. Deleting the chat deletes them, as does deleting a
 * version one references.
 */
export const builderDrafts = appSchema.table(
  "builder_drafts",
  {
    id: uuid("id").primaryKey(),
    builderSessionId: uuid("builder_session_id")
      .references((): AnyPgColumn => conversations.id, { onDelete: "cascade" })
      .notNull(),
    number: integer("number").notNull(),
    // The designer's task run that saved it; null from a person or a starter.
    savedByTaskRunId: uuid("saved_by_task_run_id").references(
      (): AnyPgColumn => taskRuns.id,
      { onDelete: "set null" },
    ),
    pipelineGraphVersionId: uuid("pipeline_graph_version_id").references(
      () => pipelineGraphVersions.id,
      { onDelete: "cascade" },
    ),
    pipelineBase: integer("pipeline_base"),
    automationVersionId: uuid("automation_version_id").references(
      (): AnyPgColumn => automationVersions.id,
      { onDelete: "cascade" },
    ),
    automationBase: integer("automation_base"),
    // When Save made this draft the session's saved state; null until then.
    savedAt: timestamp("saved_at", { withTimezone: true }),
    createdAt: createdAtColumn(),
  },
  (table) => [
    uniqueIndex("builder_drafts_session_number_unique").on(
      table.builderSessionId,
      table.number,
    ),
    index("builder_drafts_saved_by_task_run_id_idx").on(table.savedByTaskRunId),
    index("builder_drafts_pipeline_graph_version_id_idx").on(
      table.pipelineGraphVersionId,
    ),
    index("builder_drafts_automation_version_id_idx").on(
      table.automationVersionId,
    ),
    check("builder_drafts_number_check", sql`${table.number} >= 1`),
  ],
);

/**
 * Each library pick in a builder session (setups-and-library decision 33):
 * the entry, options and base key a `build` ran with, and the draft it
 * saved. Drafts hold what `build` returned but not its inputs, which a
 * library setup needs for Reconfigure and Upgrade. One row per pick or
 * option change, never updated. `build_hash` combines the content hashes of
 * the draft's items (`builder/domain/build-hash.ts`), so Save can tell when
 * the session's latest drafts are exactly a pick's build.
 */
export const builderLibraryPicks = appSchema.table(
  "builder_library_picks",
  {
    id: uuid("id").primaryKey(),
    builderSessionId: uuid("builder_session_id")
      .references((): AnyPgColumn => conversations.id, { onDelete: "cascade" })
      .notNull(),
    builderDraftId: uuid("builder_draft_id")
      .references(() => builderDrafts.id, { onDelete: "cascade" })
      .notNull(),
    // `<publisher>/<entry>`, e.g. `scarn/bug-repro`.
    entryRef: text("entry_ref").notNull(),
    resolvedVersion: text("resolved_version").notNull(),
    optionsJson: jsonb("options_json").notNull(),
    // Version of `options_json`'s shape; see `library-pick-options-stored.ts`.
    schemaVersion: integer("schema_version").notNull(),
    baseKey: text("base_key").notNull(),
    buildHash: text("build_hash").notNull(),
    createdAt: createdAtColumn(),
  },
  (table) => [
    index("builder_library_picks_session_build_hash_idx").on(
      table.builderSessionId,
      table.buildHash,
    ),
    index("builder_library_picks_builder_draft_id_idx").on(
      table.builderDraftId,
    ),
    check(
      "builder_library_picks_schema_version_check",
      sql`${table.schemaVersion} >= 1`,
    ),
  ],
);

/** The step versions a builder draft holds, each with its `base`. */
export const builderDraftSteps = appSchema.table(
  "builder_draft_steps",
  {
    builderDraftId: uuid("builder_draft_id")
      .references(() => builderDrafts.id, { onDelete: "cascade" })
      .notNull(),
    stepKey: text("step_key").notNull(),
    stepDefinitionId: uuid("step_definition_id")
      .references(() => stepDefinitions.id, { onDelete: "cascade" })
      .notNull(),
    base: integer("base"),
  },
  (table) => [
    primaryKey({ columns: [table.builderDraftId, table.stepKey] }),
    index("builder_draft_steps_step_definition_id_idx").on(
      table.stepDefinitionId,
    ),
  ],
);

export const pipelineGraphVersionSteps = appSchema.table(
  "pipeline_graph_version_steps",
  {
    pipelineGraphVersionId: uuid("pipeline_graph_version_id")
      .references(() => pipelineGraphVersions.id, { onDelete: "cascade" })
      .notNull(),
    stepKey: text("step_key").notNull(),
    stepDefinitionId: uuid("step_definition_id")
      .references(() => stepDefinitions.id, { onDelete: "restrict" })
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.pipelineGraphVersionId, table.stepKey],
    }),
    index("pipeline_graph_version_steps_step_definition_id_idx").on(
      table.stepDefinitionId,
    ),
  ],
);

/**
 * An automation: rules that start steps and pipelines when work item events
 * happen. Each publish of a changed document adds an `automation_versions`
 * row; the latest one is the one that runs. `enabled` only applies to
 * project automations (a work-item automation runs where it's attached).
 */
export const automations = appSchema.table(
  "automations",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    key: text("key").notNull(),
    title: text("title"),
    scope: automationScopeEnum("scope").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    // Who last enabled it, from the builder's Save or the enable route.
    enabledByUserId: uuid("enabled_by_user_id"),
    // The setup that owns this automation; null means git-owned.
    setupId: uuid("setup_id").references(() => setups.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index("automations_setup_id_idx").on(table.setupId),
    uniqueIndex("automations_project_key_unique").on(
      table.projectId,
      table.key,
    ),
  ],
);

export const automationVersions = appSchema.table(
  "automation_versions",
  {
    id: uuid("id").primaryKey(),
    automationId: uuid("automation_id")
      .references(() => automations.id, { onDelete: "cascade" })
      .notNull(),
    version: integer("version").notNull(),
    document: jsonb("document").notNull(),
    schemaVersion: integer("schema_version").notNull(),
    // sha256 of the canonical document.
    contentHash: text("content_hash").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
    status: versionStatusEnum("status").notNull().default("active"),
    // The designer chat (conversation) that saved this draft, kept once Save
    // makes it active; null for a version published any other way (ADR
    // 0029). Deleting the chat deletes its drafts first; this only clears it
    // on the active ones.
    builderSessionId: uuid("builder_session_id").references(
      (): AnyPgColumn => conversations.id,
      { onDelete: "set null" },
    ),
    // The active version a builder draft edits; null when it creates the key
    // (ADR 0029 decision 4). Save checks it is still the active one.
    baseVersion: integer("base_version"),
    savedByTaskRunId: uuid("saved_by_task_run_id").references(
      (): AnyPgColumn => taskRuns.id,
      { onDelete: "set null" },
    ),
    ...versionOriginColumns(),
  },
  (table) => [
    uniqueIndex("automation_versions_automation_version_unique").on(
      table.automationId,
      table.version,
    ),
    index("automation_versions_builder_session_id_idx").on(
      table.builderSessionId,
    ),
    index("automation_versions_saved_by_task_run_id_idx").on(
      table.savedByTaskRunId,
    ),
  ],
);

/**
 * A `schedule` rule of a project automation, mirrored from its latest
 * published version so the tick can find due schedules. Publishing syncs
 * rows by rule key; a removed key sets `removed_at`, and publishing it again
 * inserts a new row. Rows are never deleted on their own.
 */
export const automationSchedules = appSchema.table(
  "automation_schedules",
  {
    id: uuid("id").primaryKey(),
    automationId: uuid("automation_id")
      .references(() => automations.id, { onDelete: "cascade" })
      .notNull(),
    key: text("key").notNull(),
    cron: text("cron").notNull(),
    timezone: text("timezone").notNull(),
    concurrencyMax: integer("concurrency_max").notNull(),
    concurrencyWaiting: integer("concurrency_waiting").notNull(),
    // Named concurrency groups (`per: "project"`) the rule's runs also join.
    concurrencyGroupKeys: text("concurrency_group_keys")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }).notNull(),
    lastFiredAt: timestamp("last_fired_at", { withTimezone: true }),
    lastSkippedAt: timestamp("last_skipped_at", { withTimezone: true }),
    skippedCountSinceFire: integer("skipped_count_since_fire")
      .notNull()
      .default(0),
    lastError: text("last_error"),
    lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex("automation_schedules_automation_key_live_unique")
      .on(table.automationId, table.key)
      .where(sql`${table.removedAt} IS NULL`),
    index("automation_schedules_next_run_at_live_idx")
      .on(table.nextRunAt)
      .where(sql`${table.removedAt} IS NULL`),
  ],
);

/** Integration rules mirrored by live key from an automation's latest publish. */
export const automationEventRules = appSchema.table(
  "automation_event_rules",
  {
    id: uuid("id").primaryKey(),
    automationId: uuid("automation_id")
      .references(() => automations.id, { onDelete: "cascade" })
      .notNull(),
    key: text("key").notNull(),
    event: text("event").notNull(),
    concurrencyMax: integer("concurrency_max").notNull(),
    concurrencyWaiting: integer("concurrency_waiting").notNull(),
    concurrencyKeyJson: jsonb("concurrency_key_json"),
    concurrencyGroupKeys: text("concurrency_group_keys")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdAt: createdAtColumn(),
  },
  (table) => [
    uniqueIndex("automation_event_rules_automation_key_live_unique")
      .on(table.automationId, table.key)
      .where(sql`${table.removedAt} IS NULL`),
  ],
);

/**
 * A project's concurrency groups, whatever declared them: a step key's own
 * group (`kind: "step"`, named by the key), a schedule's own group
 * (`kind: "schedule"`, named by the schedule ID), a chat config source's
 * own group (`kind: "chat"`, named by its source: `project` for the
 * project's chat defaults) or a named group. `max` and
 * `waiting` are null for no limit. Deleting is soft (`deleted_at`); a deleted
 * group published again is restored on the same row.
 */
export const concurrencyGroups = appSchema.table(
  "concurrency_groups",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    kind: concurrencyGroupKindEnum("kind").notNull(),
    name: text("name").notNull(),
    per: concurrencyGroupPerEnum("per").notNull(),
    max: integer("max"),
    waiting: integer("waiting"),
    // Set only on named groups.
    description: text("description"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex("concurrency_groups_project_kind_name_unique").on(
      table.projectId,
      table.kind,
      table.name,
    ),
  ],
);

/** A work-item automation attached to a work item. It follows the automation's latest version. */
export const workItemAutomations = appSchema.table(
  "work_item_automations",
  {
    workItemId: uuid("work_item_id")
      .references(() => workItems.id, { onDelete: "cascade" })
      .notNull(),
    automationId: uuid("automation_id")
      .references(() => automations.id, { onDelete: "cascade" })
      .notNull(),
    // References `identity.user.id` by value without a cross-schema FK, like
    // `work_items.created_by_user_id`.
    attachedByUserId: uuid("attached_by_user_id").notNull(),
    attachedAt: timestamp("attached_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workItemId, table.automationId] }),
    index("work_item_automations_automation_id_idx").on(table.automationId),
  ],
);

/**
 * A unit of work: the instructions and the outcome. Each attempt at it is a
 * TaskRun. A pipeline step visit creates one Task (`node_visits.task_id`).
 */
export const tasks = appSchema.table(
  "tasks",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    // Null for a chat Task, which has a conversation instead, for a
    // scheduled Task, which its schedule owns, and for a step Task of a run
    // with no work item, which its run owns.
    workItemId: uuid("work_item_id").references(() => workItems.id, {
      onDelete: "restrict",
    }),
    stepDefinitionId: uuid("step_definition_id").references(
      () => stepDefinitions.id,
      { onDelete: "restrict" },
    ),
    kind: taskKindEnum("kind").notNull(),
    name: text("name"),
    prompt: text("prompt"),
    entrypointJson: jsonb("entrypoint_json"),
    toolCallJson: jsonb("tool_call_json"),
    resultSchemaJson: jsonb("result_schema_json"),
    taskExecutionConfigId: uuid("task_execution_config_id").references(
      () => taskExecutionConfigs.id,
      { onDelete: "restrict" },
    ),
    inputJson: jsonb("input_json"),
    retryJson: jsonb("retry_json"),
    // Retired: held the Task's extra connectors (`{ schemaVersion,
    // extraConnectors }`), which were removed. No longer written (new rows
    // are null); old rows are read only to warn about the connectors they
    // name (`readStoredTaskRunFacts`). To be dropped in a later migration.
    environmentSelectionJson: jsonb("environment_selection_json"),
    // What the Task's agent may do (`Grant[]`): its step definition's grants
    // when the Task started, plus `read` on `self`.
    grants: jsonb("grants_json").notNull().default([]),
    // Whether the Task's agent may ask a person for more grants; set when
    // the Task is created.
    grantRequests: boolean("grant_requests").notNull().default(false),
    // Work item changes (`WorkItemChange[]`) earlier runs recorded before
    // handing over, applied when the Task succeeds.
    heldWorkItemChangesJson: jsonb("held_work_item_changes_json")
      .notNull()
      .default([]),
    maxTurns: integer("max_turns"),
    // Its step definition's `log_archive` when the Task started.
    logArchive: logArchiveEnum("log_archive").notNull().default("always"),
    // When set, the lease a claim or heartbeat grants is this long.
    heartbeatSeconds: integer("heartbeat_seconds"),
    executionTimeoutSeconds: integer("execution_timeout_seconds"),
    status: taskLifecycleStatusEnum("status").notNull(),
    resultJson: jsonb("result_json"),
    errorJson: jsonb("error_json"),
    // Version of the row's JSON columns; see `task-stored.ts`.
    schemaVersion: integer("schema_version").notNull(),
    // References identity.user.id by value.
    startedByUserId: uuid("started_by_user_id"),
    // The automation that started the Task (or its pipeline run); null once
    // the automation is deleted.
    startedByAutomationId: uuid("started_by_automation_id").references(
      () => automations.id,
      { onDelete: "set null" },
    ),
    // The project integration (e.g. Slack) that started the Task, which has
    // no starting user then; null once the integration is deleted.
    startedByIntegrationId: uuid("started_by_integration_id").references(
      (): AnyPgColumn => projectIntegrations.id,
      { onDelete: "set null" },
    ),
    previousTaskId: uuid("previous_task_id").references(
      (): AnyPgColumn => tasks.id,
      { onDelete: "restrict" },
    ),
    // The Task's conversation, once its agent first hands over.
    conversationId: uuid("conversation_id").references(
      (): AnyPgColumn => conversations.id,
      { onDelete: "set null" },
    ),
    // The schedule that started the Task and owns it; a scheduled Task has
    // no work item. Schedules are soft-deleted, so this never dangles.
    startedByScheduleId: uuid("started_by_schedule_id").references(
      () => automationSchedules.id,
      { onDelete: "no action" },
    ),
    startedByEventRuleId: uuid("started_by_event_rule_id").references(
      () => automationEventRules.id,
      { onDelete: "no action" },
    ),
    // The cron time a scheduled Task runs for.
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
    // The pipeline run a step Task belongs to; deleting the run deletes it.
    pipelineRunId: uuid("pipeline_run_id").references(
      (): AnyPgColumn => pipelineRuns.id,
      { onDelete: "cascade" },
    ),
    // The resolved chat config of a chat Task (ADR 0025); null on every
    // other Task. Read through `readStoredTask`.
    chatConfigJson: jsonb("chat_config_json"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index("tasks_project_id_idx").on(table.projectId),
    uniqueIndex("tasks_started_by_schedule_id_scheduled_for_unique").on(
      table.startedByScheduleId,
      table.scheduledFor,
    ),
    index("tasks_started_by_schedule_id_status_scheduled_for_idx").on(
      table.startedByScheduleId,
      table.status,
      table.scheduledFor.desc(),
    ),
    index("tasks_conversation_id_created_at_idx").on(
      table.conversationId,
      table.createdAt,
    ),
    // A conversation has at most one Task with the floor (live, not waiting
    // to start) and at most one follow-up waiting for a place or its turn
    // (`waiting_for_turn`, `waiting_for_concurrency_slot`). The predicates
    // don't name `waiting_for_turn`: the migration adding it runs in the same
    // transaction as these indexes, and Postgres refuses a new enum value there.
    uniqueIndex("tasks_conversation_id_live_unique")
      .on(table.conversationId)
      .where(
        sql`${table.status} in ('waiting_for_work', 'queued', 'running', 'waiting_for_person')`,
      ),
    uniqueIndex("tasks_conversation_id_waiting_unique")
      .on(table.conversationId)
      .where(
        sql`${table.status} not in ('waiting_for_work', 'queued', 'running', 'waiting_for_person', 'succeeded', 'failed', 'cancelled')`,
      ),
    index("tasks_work_item_id_idx").on(table.workItemId),
    index("tasks_status_idx").on(table.status),
    index("tasks_step_definition_id_idx").on(table.stepDefinitionId),
    index("tasks_task_execution_config_id_idx").on(table.taskExecutionConfigId),
    index("tasks_previous_task_id_idx").on(table.previousTaskId),
    index("tasks_started_by_automation_id_idx").on(table.startedByAutomationId),
    index("tasks_started_by_integration_id_idx").on(
      table.startedByIntegrationId,
    ),
    index("tasks_pipeline_run_id_idx").on(table.pipelineRunId),
    check(
      "tasks_kind_instructions_check",
      sql`(${table.kind} = 'agent' AND ${table.prompt} IS NOT NULL AND ${table.entrypointJson} IS NULL AND ${table.toolCallJson} IS NULL) OR (${table.kind} = 'code' AND ${table.entrypointJson} IS NOT NULL AND ${table.prompt} IS NULL AND ${table.toolCallJson} IS NULL) OR (${table.kind}::text = 'mcp_tool' AND ${table.toolCallJson} IS NOT NULL AND ${table.prompt} IS NULL AND ${table.entrypointJson} IS NULL)`,
    ),
    check(
      "tasks_owner_check",
      sql`${table.workItemId} IS NOT NULL OR ${table.conversationId} IS NOT NULL OR ${table.startedByScheduleId} IS NOT NULL OR ${table.startedByEventRuleId} IS NOT NULL OR ${table.startedByIntegrationId} IS NOT NULL OR ${table.pipelineRunId} IS NOT NULL`,
    ),
    check(
      "tasks_chat_config_conversation_check",
      sql`${table.chatConfigJson} IS NULL OR ${table.conversationId} IS NOT NULL`,
    ),
    check("tasks_schema_version_check", sql`${table.schemaVersion} >= 1`),
  ],
);

/**
 * The concurrency group instances a Task is in, stored when the Task is
 * created. `scope` is the group's `per` value: the work item ID, or `''` for
 * a project-wide group.
 */
export const taskConcurrencyGroups = appSchema.table(
  "task_concurrency_groups",
  {
    taskId: uuid("task_id")
      .references(() => tasks.id, { onDelete: "cascade" })
      .notNull(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    concurrencyGroupId: uuid("concurrency_group_id")
      .references(() => concurrencyGroups.id)
      .notNull(),
    scope: text("scope").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.concurrencyGroupId] }),
    index("task_concurrency_groups_group_scope_idx").on(
      table.concurrencyGroupId,
      table.scope,
    ),
  ],
);

export const taskRuns = appSchema.table(
  "task_runs",
  {
    id: uuid("id").primaryKey(),
    taskId: uuid("task_id")
      .references(() => tasks.id, { onDelete: "cascade" })
      .notNull(),
    // The run is attempt `attempt` of turn `turn`, both 1-based: a reply
    // starts the next turn, a retry is the next attempt of the same turn.
    turn: integer("turn").notNull(),
    attempt: integer("attempt").notNull(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    workItemId: uuid("work_item_id").references(() => workItems.id, {
      onDelete: "restrict",
    }),
    // Partial truth: this column can read `running` for a Task every API
    // reports as `abandoned`/`timeout`. Liveness (lease/deadline expiry) is
    // derived at read time by `TaskRunEntity`'s `status` getter and never
    // persisted. Any direct query must apply the clocks itself to get the
    // effective status. `yielded` is terminal: the agent handed the
    // conversation to a person, and the reply starts a new Task.
    status: taskStatusEnum("status").notNull(),
    // Set on completion and never changed afterwards.
    resultJson: jsonb("result_json"),
    errorJson: jsonb("error_json"),
    // Object-storage key of the agent session exported on yield.
    sessionObjectKey: text("session_object_key"),
    // Whether the worker restored the previous attempt's session; null when
    // there was nothing to restore.
    sessionRestored: boolean("session_restored"),
    // The branch to start from, set by whoever creates the Task.
    baseBranch: text("base_branch"),
    // The full commit object ID the run checks out, copied to later runs.
    baseCommit: text("base_commit"),
    // The named environment version the run uses, pinned when its worker
    // context is first built and copied to later runs.
    environmentVersionId: uuid("environment_version_id").references(
      () => environmentVersions.id,
      { onDelete: "set null" },
    ),
    // Reported by the worker on completion or yield.
    workBranch: text("work_branch"),
    createdFromBranch: text("created_from_branch"),
    // A chat run's `work_branch` commit, as the worker saw it pushed at the
    // end of the run; the next turn pins to it. Null for other runs.
    headCommit: text("head_commit"),
    claimedBy: text("claimed_by"),
    // References identity.user.id by value; the user whose credentials
    // claimed the run.
    claimedByUserId: uuid("claimed_by_user_id"),
    // The claiming worker's machine (`machines.machine_id` of
    // `claimed_by_user_id`), when the worker sent one; by value, no FK.
    claimedByMachineId: text("claimed_by_machine_id"),
    claimToken: text("claim_token"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    /**
     * When the worker reported its runtime ready under the current claim;
     * the first report wins and each claim resets it.
     */
    runtimeReadyAt: timestamp("runtime_ready_at", { withTimezone: true }),
    /**
     * Milliseconds from claim to the first runtime-ready report under the
     * current claim. Kept after the claim is released so finished runs still
     * count toward start-time stats; each claim resets it.
     */
    runtimeStartMs: integer("runtime_start_ms"),
    /** Project store calls made under the current claim; reset on each claim. */
    storeCallCount: integer("store_call_count").notNull().default(0),
    /** Project Files calls made under the current claim; reset on each claim. */
    filesCallCount: integer("files_call_count").notNull().default(0),
    lastHeartbeatAt: timestamp("last_heartbeat_at", { withTimezone: true }),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    executionDeadlineAt: timestamp("execution_deadline_at", {
      withTimezone: true,
    }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    /** Object-storage key of the finalized NDJSON log archive, once flushed. */
    logArchiveStoreRef: text("log_archive_store_ref"),
    logArchiveSizeBytes: bigint("log_archive_size_bytes", { mode: "number" }),
    /**
     * When the log archive was written to object storage. Set alongside
     * `log_archive_store_ref`/`log_archive_size_bytes` by `setLogArchive`. Lets
     * storage-usage reconciliation (billing/usage-meter) determine whether an
     * archive has aged past the S3 lifecycle expiration window WITHOUT calling
     * S3 — see `STORAGE_RETENTION_DAYS` / `isArchiveExpired`. Nullable: pre-existing
     * archive rows have no timestamp and are treated as present until cleared.
     */
    logArchivedAt: timestamp("log_archived_at", { withTimezone: true }),
    // Size of the exported agent session at `session_object_key`.
    sessionSizeBytes: bigint("session_size_bytes", { mode: "number" }),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index("task_runs_project_id_idx").on(table.projectId),
    index("task_runs_status_idx").on(table.status),
    index("task_runs_log_archived_at_idx").on(table.logArchivedAt),
    index("task_runs_work_item_id_idx").on(table.workItemId),
    index("task_runs_project_running_created_at_idx")
      .on(table.projectId, table.createdAt, table.id)
      .where(sql`${table.status} = 'running'`),
    // The Environments page's 7-day run stats, by environment version.
    // Drizzle has no `INCLUDE`, so the version is the last key column.
    index("task_runs_project_created_at_idx").on(
      table.projectId,
      table.createdAt,
      table.environmentVersionId,
    ),
    uniqueIndex("task_runs_task_id_turn_attempt_unique").on(
      table.taskId,
      table.turn,
      table.attempt,
    ),
    uniqueIndex("task_runs_task_id_live_unique")
      .on(table.taskId)
      .where(sql`${table.status} in ('queued', 'running')`),
  ],
);

/**
 * Object-storage prefixes of a deleted run still to be removed. `project_id`
 * and `task_run_id` are plain values with no foreign keys, so a sweep outlives
 * the run, Task, project or org it belonged to. `last_error` holds an error
 * code only, never transcript content.
 */
export const storageSweeps = appSchema.table(
  "storage_sweeps",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id").notNull(),
    taskRunId: uuid("task_run_id").notNull(),
    notBefore: timestamp("not_before", { withTimezone: true }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt: createdAtColumn(),
  },
  (table) => [index("storage_sweeps_not_before_idx").on(table.notBefore)],
);

export const taskGrantRequestStatusEnum = pgEnum("task_grant_request_status", [
  "pending",
  "decided",
  "unanswered",
  "withdrawn",
]);

/**
 * A Task's agent asking a person for more grants when it hands over. A Task
 * has at most one `pending` request. Approved grants are added to the Task.
 */
export const taskGrantRequests = appSchema.table(
  "task_grant_requests",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    taskId: uuid("task_id")
      .references(() => tasks.id, { onDelete: "cascade" })
      .notNull(),
    // The run that handed over with the request.
    taskRunId: uuid("task_run_id")
      .references(() => taskRuns.id, { onDelete: "cascade" })
      .notNull(),
    reason: text("reason").notNull(),
    // The grants (`Grant[]`) the agent asked for.
    requestedJson: jsonb("requested_json").notNull(),
    status: taskGrantRequestStatusEnum("status").notNull(),
    // The grants a person approved; null until decided, `[]` is a deny.
    approvedJson: jsonb("approved_json"),
    note: text("note"),
    // References identity.user.id by value.
    decidedByUserId: uuid("decided_by_user_id"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    // Version of the row's JSON columns; see `grant-request-stored.ts`.
    schemaVersion: integer("schema_version").notNull(),
    createdAt: createdAtColumn(),
  },
  (table) => [
    index("task_grant_requests_project_id_idx").on(table.projectId),
    index("task_grant_requests_task_id_idx").on(table.taskId),
    index("task_grant_requests_task_run_id_idx").on(table.taskRunId),
    uniqueIndex("task_grant_requests_task_id_pending_unique")
      .on(table.taskId)
      .where(sql`${table.status} = 'pending'`),
    check(
      "task_grant_requests_schema_version_check",
      sql`${table.schemaVersion} >= 1`,
    ),
  ],
);

/**
 * A conversation between an agent and people. Pipeline-unaware: a Task points
 * at its conversation through `tasks.conversation_id`.
 */
export const conversations = appSchema.table(
  "conversations",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    workItemId: uuid("work_item_id").references(() => workItems.id, {
      onDelete: "cascade",
    }),
    status: conversationStatusEnum("status").notNull(),
    // A keyed conversation's project-scoped key, named by a pipeline step's
    // `conversation.key`; null for a conversation opened by a Task.
    key: text("key"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index("conversations_project_id_idx").on(table.projectId),
    index("conversations_work_item_id_idx").on(table.workItemId),
    uniqueIndex("conversations_project_id_key_unique").on(
      table.projectId,
      table.key,
    ),
  ],
);

export const conversationMessages = appSchema.table(
  "conversation_messages",
  {
    id: uuid("id").primaryKey(),
    conversationId: uuid("conversation_id")
      .references(() => conversations.id, { onDelete: "cascade" })
      .notNull(),
    authorKind: conversationMessageAuthorKindEnum("author_kind").notNull(),
    // References identity.user.id by value; null for agent messages.
    authorUserId: uuid("author_user_id"),
    // `{ provider, id, displayName }`: who wrote a person message from outside
    // Scarn (a Slack user); set exactly when a person message has no
    // `author_user_id`.
    authorExternalJson: jsonb("author_external_json"),
    // The attempt that wrote an agent message.
    taskRunId: uuid("task_run_id").references(() => taskRuns.id, {
      onDelete: "set null",
    }),
    // The attempt a person or system message was delivered into.
    deliveredToTaskRunId: uuid("delivered_to_task_run_id").references(
      () => taskRuns.id,
      {
        onDelete: "set null",
      },
    ),
    body: text("body").notNull(),
    // The grant request an agent message carries, or whose decision a
    // system message records.
    grantRequestId: uuid("grant_request_id").references(
      (): AnyPgColumn => taskGrantRequests.id,
      { onDelete: "set null" },
    ),
    // `reply` or `steer` (a person's message that retried a step). Text with
    // a check, not an enum: a new enum value can't be used in the migration
    // batch that adds it.
    kind: text("kind").notNull().default("reply"),
    // The text a steer message quotes from the step's output.
    quoteText: text("quote_text"),
    createdAt: createdAtColumn(),
  },
  (table) => [
    index("conversation_messages_conversation_id_created_at_idx").on(
      table.conversationId,
      table.createdAt,
    ),
    index("conversation_messages_task_run_id_idx").on(table.taskRunId),
    index("conversation_messages_grant_request_id_idx").on(
      table.grantRequestId,
    ),
    check(
      "conversation_messages_kind_check",
      sql`${table.kind} in ('reply', 'steer')`,
    ),
    check(
      "conversation_messages_author_check",
      sql`case ${table.authorKind}
        when 'agent' then ${table.authorUserId} is null and ${table.authorExternalJson} is null
        when 'person' then (${table.authorUserId} is null) <> (${table.authorExternalJson} is null)
        else ${table.authorUserId} is not null and ${table.authorExternalJson} is null
      end`,
    ),
  ],
);

/**
 * One external agent session in one container, owned by one Task (D-11). A
 * conversation that outlives a container is a chain of rows sharing
 * `conversation_root_id`, which the root row sets to its own `id`.
 */
export const agentSessions = appSchema.table(
  "agent_sessions",
  {
    id: uuid("id").primaryKey(),
    taskRunId: uuid("task_run_id")
      .references((): AnyPgColumn => taskRuns.id, { onDelete: "cascade" })
      .notNull(),
    conversationRootId: uuid("conversation_root_id").references(
      (): AnyPgColumn => agentSessions.id,
      { onDelete: "set null" },
    ),
    parentAgentSessionId: uuid("parent_agent_session_id").references(
      (): AnyPgColumn => agentSessions.id,
      { onDelete: "set null" },
    ),
    provider: text("provider").notNull(),
    externalSessionId: text("external_session_id").notNull(),
    status: agentSessionStatusEnum("status").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index("agent_sessions_task_run_id_idx").on(table.taskRunId),
    index("agent_sessions_conversation_root_id_idx").on(
      table.conversationRootId,
    ),
    index("agent_sessions_parent_agent_session_id_idx").on(
      table.parentAgentSessionId,
    ),
    uniqueIndex("agent_sessions_provider_external_session_id_unique").on(
      table.provider,
      table.externalSessionId,
    ),
  ],
);

/**
 * Live feed buffer for task logs (the "hot path"). Treated as a
 * transient ring buffer: rows are appended while a step runs, flushed to the
 * durable object-storage archive on completion, then purged. `seq` is the
 * monotonic per-step offset cursor used for incremental reads; the unique
 * (task_run_id, seq) index makes worker appends idempotent.
 */
export const taskLogLines = appSchema.table(
  "task_log_lines",
  {
    id: uuid("id").primaryKey(),
    taskRunId: uuid("task_run_id")
      .references(() => taskRuns.id, { onDelete: "cascade" })
      .notNull(),
    seq: bigint("seq", { mode: "number" }).notNull(),
    stream: taskLogStreamEnum("stream").notNull(),
    ts: timestamp("ts", { withTimezone: true }).notNull(),
    content: text("content").notNull(),
    level: taskLogLevelEnum("level").notNull().default("info"),
    createdAt: createdAtColumn(),
  },
  (table) => [
    uniqueIndex("task_log_lines_task_run_seq_unique").on(
      table.taskRunId,
      table.seq,
    ),
    index("task_log_lines_task_run_seq_idx").on(table.taskRunId, table.seq),
  ],
);

export const taskArtifactBundleStatusEnum = pgEnum(
  "task_artifact_bundle_status",
  ["pending", "ready", "failed"],
);

/**
 * An artifact bundle: a folder of member files (ordinary `taskArtifacts` rows
 * linked by `bundleId`) with an HTML entry page. Created `pending`; finalize
 * marks it `ready` once every manifest member has uploaded, or `failed`.
 * `rootPath` and `entryPath` are run-relative store paths.
 */
export const taskArtifactBundles = appSchema.table(
  "task_artifact_bundles",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    taskRunId: uuid("task_run_id")
      .references(() => taskRuns.id, { onDelete: "cascade" })
      .notNull(),
    name: text("name").notNull(),
    /** The declared result field this bundle fills; null for an undeclared bundle. */
    fieldPath: text("field_path"),
    rootPath: text("root_path").notNull(),
    entryPath: text("entry_path").notNull(),
    status: taskArtifactBundleStatusEnum("status").notNull().default("pending"),
    fileCount: integer("file_count"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    createdAt: createdAtColumn(),
    finalizedAt: timestamp("finalized_at", { withTimezone: true }),
    /**
     * Set by `clearExpiredArtifacts` once the bundle ages past
     * `STORAGE_RETENTION_DAYS`, alongside the clearing of its members' bytes.
     * The row stays readable so an expired link can say so.
     */
    expiredAt: timestamp("expired_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("task_artifact_bundles_task_run_name_unique").on(
      table.taskRunId,
      table.name,
    ),
    index("task_artifact_bundles_project_id_idx").on(table.projectId),
    index("task_artifact_bundles_status_created_at_idx").on(
      table.status,
      table.createdAt,
    ),
  ],
);

export const artifactShareCreatedViaEnum = pgEnum(
  "artifact_share_created_via",
  ["person", "step"],
);

/**
 * A share link for an artifact bundle. The link's token is derived from the
 * share id with `ARTIFACT_SHARE_SECRET` (nothing secret is stored), so a
 * share can be rebuilt at any time. Revoking sets `revokedAt`; a bundle has at
 * most one active (unrevoked) share.
 */
export const artifactShares = appSchema.table(
  "artifact_shares",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    bundleId: uuid("bundle_id")
      .references(() => taskArtifactBundles.id, { onDelete: "cascade" })
      .notNull(),
    createdVia: artifactShareCreatedViaEnum("created_via").notNull(),
    createdByUserId: uuid("created_by_user_id"),
    createdByTaskId: uuid("created_by_task_id").references(
      (): AnyPgColumn => tasks.id,
      { onDelete: "set null" },
    ),
    createdAt: createdAtColumn(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedByUserId: uuid("revoked_by_user_id"),
  },
  (table) => [
    uniqueIndex("artifact_shares_bundle_active_unique")
      .on(table.bundleId)
      .where(sql`${table.revokedAt} IS NULL`),
    index("artifact_shares_project_id_idx").on(table.projectId),
  ],
);

export const taskArtifacts = appSchema.table(
  "task_artifacts",
  {
    id: uuid("id").primaryKey(),
    taskRunId: uuid("task_run_id")
      .references(() => taskRuns.id, { onDelete: "cascade" })
      .notNull(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    /** The bundle this file is a member of; null for a standalone artifact. */
    bundleId: uuid("bundle_id").references(() => taskArtifactBundles.id, {
      onDelete: "set null",
    }),
    relativeStorePath: text("relative_store_path").notNull(),
    /**
     * Object-storage key (the S3 key) the artifact was uploaded under.
     * Nullable: nulled out once the artifact ages past `STORAGE_RETENTION_DAYS`
     * (see `clearExpiredArtifacts`), mirroring the S3 lifecycle rule that
     * expires the underlying object under the same window.
     */
    objectKey: text("object_key"),
    /**
     * Fully-qualified store reference, e.g. `s3://bucket/key`. Nullable for the
     * same reason as `objectKey` above — cleared once the artifact expires.
     */
    storeRef: text("store_ref"),
    /**
     * Nullable for the same reason as `objectKey`/`storeRef` above — cleared
     * once the artifact expires.
     */
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    contentType: text("content_type"),
    kind: text("kind").notNull().default("generic"),
    /**
     * Set once at insert and never updated. Serves directly as the aging
     * anchor for expiry (see `STORAGE_RETENTION_DAYS` / `clearExpiredArtifacts`)
     * — unlike `taskRuns.logArchivedAt`, artifacts need no separate
     * "archived at" column since they are never rewritten after creation.
     */
    createdAt: createdAtColumn(),
    /**
     * Soft-delete marker: set when an artifact is deleted by a user, null
     * while the artifact is still active. Mirrors the nullable-timestamp
     * style of `pipelineGraphs.archivedAt` and `taskRuns.logArchivedAt`.
     */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("task_artifacts_task_run_id_idx").on(table.taskRunId),
    index("task_artifacts_created_at_idx").on(table.createdAt),
    index("task_artifacts_project_id_idx").on(table.projectId),
    index("task_artifacts_bundle_id_idx").on(table.bundleId),
    index("task_artifacts_project_deleted_idx").on(
      table.projectId,
      table.deletedAt,
    ),
    // Trigram index for `/runs` search: `relative_store_path ILIKE '%q%'`.
    index("task_artifacts_relative_store_path_trgm_idx").using(
      "gin",
      table.relativeStorePath.op("gin_trgm_ops"),
    ),
  ],
);

/**
 * Failed artifact-upload attempts — a SEPARATE concept from
 * `taskArtifacts` above, not a status column on that table.
 * `taskArtifacts` means "successfully stored, full stop" throughout
 * the codebase (retention nulling, usage-metering events, download-URL
 * minting all assume success); a failed upload never produced a row there.
 * This table is purely informational — it is never read by policy
 * evaluation. Failure rows carry no bytes, so expiry hard-deletes them
 * outright (see `deleteExpiredFailures`) rather than nulling columns like
 * `clearExpiredArtifacts` does above.
 */
export const taskArtifactFailures = appSchema.table(
  "task_artifact_failures",
  {
    id: uuid("id").primaryKey(),
    taskRunId: uuid("task_run_id")
      .references(() => taskRuns.id, { onDelete: "cascade" })
      .notNull(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    relativeStorePath: text("relative_store_path").notNull(),
    attemptedSizeBytes: bigint("attempted_size_bytes", {
      mode: "number",
    }).notNull(),
    kind: text("kind").notNull().default("generic"),
    errorCode: text("error_code").notNull(),
    errorMessage: text("error_message").notNull(),
    httpStatus: integer("http_status"),
    /**
     * Sole aging anchor for expiry — mirrors `taskArtifacts.createdAt`
     * above. Reuses the same `STORAGE_RETENTION_DAYS` window.
     */
    createdAt: createdAtColumn(),
  },
  (table) => [
    index("task_artifact_failures_task_run_created_idx").on(
      table.taskRunId,
      table.createdAt.desc(),
    ),
  ],
);

/**
 * The outcome of resolving each artifact field (`x-scarn-artifact` in the
 * result schema) of a Task's result, written when the Task completes.
 * `artifact_id` is null when the artifact was unavailable; the reason is one
 * of `not_reported | wrong_extension | not_found | upload_failed:<detail>`.
 */
export const taskArtifactResolutions = appSchema.table(
  "task_artifact_resolutions",
  {
    taskRunId: uuid("task_run_id")
      .references(() => taskRuns.id, { onDelete: "cascade" })
      .notNull(),
    resultPath: text("result_path").notNull(),
    artifactId: uuid("artifact_id").references(() => taskArtifacts.id, {
      onDelete: "set null",
    }),
    unavailableReason: text("unavailable_reason"),
    createdAt: createdAtColumn(),
  },
  (table) => [
    primaryKey({ columns: [table.taskRunId, table.resultPath] }),
    index("task_artifact_resolutions_artifact_id_idx").on(table.artifactId),
  ],
);

export const userNotifications = appSchema.table(
  "user_notifications",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    workItemId: uuid("work_item_id").references(() => workItems.id, {
      onDelete: "set null",
    }),
    pipelineExecutionId: uuid("pipeline_execution_id").references(
      () => pipelineRuns.id,
      { onDelete: "set null" },
    ),
    taskId: uuid("task_id").references(() => tasks.id, {
      onDelete: "set null",
    }),
    agentSessionId: uuid("agent_session_id").references(
      () => agentSessions.id,
      { onDelete: "set null" },
    ),
    // References identity.user.id by value; null for a notification to the
    // whole project rather than one person.
    recipientUserId: uuid("recipient_user_id"),
    kind: userNotificationKindEnum("kind").notNull(),
    audience: notificationAudienceEnum("audience").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    priority: notificationPriorityEnum("priority").notNull().default("normal"),
    source: notificationSourceEnum("source").notNull(),
    status: userNotificationStatusEnum("status").notNull().default("pending"),
    // Kind-specific structured data (e.g. feedback_request: category/urgency).
    payloadJson: jsonb("payload_json"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("user_notifications_project_id_idx").on(table.projectId),
    index("user_notifications_work_item_id_idx").on(table.workItemId),
    index("user_notifications_project_status_idx").on(
      table.projectId,
      table.status,
    ),
    index("user_notifications_project_recipient_idx").on(
      table.projectId,
      table.recipientUserId,
    ),
  ],
);

export const notificationDeliveries = appSchema.table(
  "notification_deliveries",
  {
    id: uuid("id").primaryKey(),
    notificationId: uuid("notification_id")
      .references(() => userNotifications.id, { onDelete: "cascade" })
      .notNull(),
    channel: notificationChannelEnum("channel").notNull(),
    status: notificationDeliveryStatusEnum("status")
      .notNull()
      .default("pending"),
    suppressionReason: text("suppression_reason"),
    externalUrl: text("external_url"),
    externalId: text("external_id"),
    /**
     * `work_item_platform_comment` only: the per-marker artifact resolution
     * of the draft body, then the per-marker outcomes once approved. Null
     * when the body has no artifact markers.
     */
    artifactResolutionJson: jsonb("artifact_resolution_json"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (table) => [
    index("notification_deliveries_notification_id_idx").on(
      table.notificationId,
    ),
    uniqueIndex("notification_deliveries_notification_channel_unique").on(
      table.notificationId,
      table.channel,
    ),
  ],
);

// --- Pipeline runs. A run records visits (the run entered node X, on lane
// L, from visit V); status columns hold only the engine's decisions, and
// whether a step is queued or running is read from its Task.

export const pipelineRuns = appSchema.table(
  "pipeline_runs",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    // Null for a run with no work item (ADR 0026).
    workItemId: uuid("work_item_id").references(() => workItems.id, {
      onDelete: "restrict",
    }),
    pipelineGraphId: uuid("pipeline_graph_id")
      .references(() => pipelineGraphs.id, { onDelete: "restrict" })
      .notNull(),
    pipelineGraphVersionId: uuid("pipeline_graph_version_id")
      .references(() => pipelineGraphVersions.id, { onDelete: "restrict" })
      .notNull(),
    status: pipelineRunStatusEnum("status").notNull(),
    // The latest attempt's number; this row always holds that attempt's state.
    attemptNumber: integer("attempt_number").notNull().default(1),
    // The run's resolved, validated input; `{}` when the pipeline declares
    // none. Read through `readStoredPipelineRunInput`.
    inputJson: jsonb("input_json").notNull(),
    conversationKey: text("conversation_key"),
    // The args of the succeed node that completed the run; null until it
    // succeeds, and cleared when a rerun reopens it. Read through
    // `readStoredPipelineRunOutput`.
    outputJson: jsonb("output_json"),
    // The succeed/fail node the run ended at.
    endNodeId: text("end_node_id"),
    errorJson: jsonb("error_json"),
    // The user who started the run; null for runs a system path created
    // (an automation). References
    // `identity.user.id` by uuid value WITHOUT a cross-schema FK, matching
    // `projects.created_by_user_id`.
    triggeredByUserId: uuid("triggered_by_user_id"),
    // The automation that started the run; null once it is deleted.
    startedByAutomationId: uuid("started_by_automation_id").references(
      () => automations.id,
      { onDelete: "set null" },
    ),
    // The schedule that started the run and owns it. Schedules are
    // soft-deleted, so this never dangles.
    startedByScheduleId: uuid("started_by_schedule_id").references(
      () => automationSchedules.id,
      { onDelete: "no action" },
    ),
    startedByEventRuleId: uuid("started_by_event_rule_id").references(
      () => automationEventRules.id,
      { onDelete: "no action" },
    ),
    // The event rule's admission scope the run counts in: its resolved
    // `concurrency.key`, or `''` when the rule has none.
    admissionScope: text("admission_scope").notNull().default(""),
    // The cron time a scheduled run runs for.
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
    cancelledByUserId: uuid("cancelled_by_user_id"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index("pipeline_runs_project_id_idx").on(table.projectId),
    index("pipeline_runs_project_created_at_id_idx").on(
      table.projectId,
      table.createdAt,
      table.id,
    ),
    index("pipeline_runs_pipeline_graph_id_idx").on(table.pipelineGraphId),
    index("pipeline_runs_pipeline_graph_version_id_idx").on(
      table.pipelineGraphVersionId,
    ),
    index("pipeline_runs_work_item_id_idx").on(table.workItemId),
    index("pipeline_runs_started_by_automation_id_idx").on(
      table.startedByAutomationId,
    ),
    uniqueIndex("pipeline_runs_started_by_schedule_id_scheduled_for_unique").on(
      table.startedByScheduleId,
      table.scheduledFor,
    ),
    index("pipeline_runs_completed_at_idx").on(table.completedAt),
    index("pipeline_runs_started_by_event_rule_id_idx").on(
      table.startedByEventRuleId,
    ),
  ],
);

/**
 * One attempt of a run (ADR 0044). The columns from `status` down are the
 * attempt's snapshot, written once, when the next attempt starts; until then
 * the run's own rows hold them. Attempt 1 has no row until attempt 2 starts:
 * it is read from `pipeline_runs`.
 */
export const pipelineRunAttempts = appSchema.table(
  "pipeline_run_attempts",
  {
    pipelineRunId: uuid("pipeline_run_id")
      .references(() => pipelineRuns.id, { onDelete: "cascade" })
      .notNull(),
    number: integer("number").notNull(),
    kind: pipelineRunAttemptKindEnum("kind").notNull(),
    // The visit re-run, steered or overruled.
    fromVisitId: uuid("from_visit_id").references(
      (): AnyPgColumn => nodeVisits.id,
      { onDelete: "set null" },
    ),
    // References `identity.user.id` by value; null when an automation started
    // the run.
    startedByUserId: uuid("started_by_user_id"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    status: pipelineRunStatusEnum("status"),
    endNodeId: text("end_node_id"),
    cancelledByUserId: uuid("cancelled_by_user_id"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    errorJson: jsonb("error_json"),
    outputJson: jsonb("output_json"),
    // The mutable state of every lane group and lane, by id.
    lanesJson: jsonb("lanes_json"),
    schemaVersion: integer("schema_version").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.pipelineRunId, table.number] }),
    check(
      "pipeline_run_attempts_schema_version_check",
      sql`${table.schemaVersion} >= 1`,
    ),
  ],
);

/** One split taken (an `each` route or a `match: "all"` node): the lanes it spawned share this group. */
export const laneGroups = appSchema.table(
  "lane_groups",
  {
    id: uuid("id").primaryKey(),
    pipelineRunId: uuid("pipeline_run_id")
      .references(() => pipelineRuns.id, { onDelete: "cascade" })
      .notNull(),
    parentLaneId: uuid("parent_lane_id").references(
      (): AnyPgColumn => lanes.id,
      { onDelete: "cascade" },
    ),
    spawnedByVisitId: uuid("spawned_by_visit_id")
      .references((): AnyPgColumn => nodeVisits.id, { onDelete: "cascade" })
      .notNull(),
    kind: laneGroupKindEnum("kind").notNull(),
    laneCount: integer("lane_count").notNull(),
    maxConcurrency: integer("max_concurrency"),
    // `{ count }` or `{ percent }`: exactly one of the two is set.
    toleratedFailuresCount: integer("tolerated_failures_count"),
    toleratedFailuresPercent: doublePrecision("tolerated_failures_percent"),
    status: laneGroupStatusEnum("status").notNull(),
    createdAt: createdAtColumn(),
  },
  (table) => [
    index("lane_groups_pipeline_run_id_idx").on(table.pipelineRunId),
    index("lane_groups_spawned_by_visit_id_idx").on(table.spawnedByVisitId),
    index("lane_groups_parent_lane_id_idx").on(table.parentLaneId),
    check(
      "lane_groups_tolerated_failures_check",
      sql`num_nonnulls(${table.toleratedFailuresCount}, ${table.toleratedFailuresPercent}) = 1`,
    ),
  ],
);

export const lanes = appSchema.table(
  "lanes",
  {
    id: uuid("id").primaryKey(),
    laneGroupId: uuid("lane_group_id")
      .references((): AnyPgColumn => laneGroups.id, { onDelete: "cascade" })
      .notNull(),
    index: integer("index").notNull(),
    itemJson: jsonb("item_json"),
    routeJson: jsonb("route").notNull(),
    origin: laneOriginEnum("origin").notNull(),
    status: laneStatusEnum("status").notNull(),
    // The lane's live arrival at a merge (a `partial` route); a rerun clears it.
    arrivedAtNodeId: text("arrived_at_node_id"),
    arrivalArgsJson: jsonb("arrival_args_json"),
    arrivedFromVisitId: uuid("arrived_from_visit_id").references(
      (): AnyPgColumn => nodeVisits.id,
      { onDelete: "set null" },
    ),
    arrivalTransitionJson: jsonb("arrival_transition"),
    mergedIntoVisitId: uuid("merged_into_visit_id").references(
      (): AnyPgColumn => nodeVisits.id,
      { onDelete: "set null" },
    ),
    schemaVersion: integer("schema_version").notNull(),
    createdAt: createdAtColumn(),
  },
  (table) => [
    uniqueIndex("lanes_group_index_unique").on(table.laneGroupId, table.index),
    check("lanes_schema_version_check", sql`${table.schemaVersion} >= 1`),
  ],
);

/**
 * A standalone event delivery waiting for a keyed conversation's turn.
 * Intent exists before its Task; scalar snapshots preserve the delivery's
 * target and ownership without inventing a pipeline run or changing args.
 */
export const standaloneConversationTurns = appSchema.table(
  "standalone_conversation_turns",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    conversationId: uuid("conversation_id")
      .references(() => conversations.id, { onDelete: "cascade" })
      .notNull(),
    stepDefinitionId: uuid("step_definition_id")
      .references(() => stepDefinitions.id, { onDelete: "restrict" })
      .notNull(),
    startedByAutomationId: uuid("started_by_automation_id").references(
      () => automations.id,
      { onDelete: "set null" },
    ),
    startedByEventRuleId: uuid("started_by_event_rule_id")
      .references(() => automationEventRules.id, { onDelete: "no action" })
      .notNull(),
    concurrencyMax: integer("concurrency_max").notNull(),
    concurrencyWaiting: integer("concurrency_waiting").notNull(),
    // The event rule's admission scope (its resolved `concurrency.key`, or `''`).
    admissionScope: text("admission_scope").notNull().default(""),
    concurrencyGroupKeys: text("concurrency_group_keys").array().notNull(),
    inputJson: jsonb("input_json"),
    state: text("state").notNull(),
    taskId: uuid("task_id").references(() => tasks.id, {
      onDelete: "no action",
    }),
    reason: text("reason"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index("standalone_conversation_turns_pending_idx")
      .on(table.conversationId, table.createdAt, table.id)
      .where(sql`${table.state} = 'pending'`),
    index("standalone_conversation_turns_event_rule_idx").on(
      table.startedByEventRuleId,
      table.state,
    ),
    uniqueIndex("standalone_conversation_turns_task_unique").on(table.taskId),
    check(
      "standalone_conversation_turns_state_check",
      sql`${table.state} in ('pending', 'started', 'cancelled', 'skipped')`,
    ),
    check(
      "standalone_conversation_turns_task_check",
      sql`(${table.state} = 'started') = (${table.taskId} is not null)`,
    ),
  ],
);

export const standaloneTurnConcurrencyGroups = appSchema.table(
  "standalone_turn_concurrency_groups",
  {
    turnId: uuid("turn_id")
      .references(() => standaloneConversationTurns.id, { onDelete: "cascade" })
      .notNull(),
    concurrencyGroupId: uuid("concurrency_group_id")
      .references(() => concurrencyGroups.id)
      .notNull(),
    scope: text("scope").notNull(),
    holding: boolean("holding").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.turnId, table.concurrencyGroupId] }),
    index("standalone_turn_concurrency_groups_group_scope_idx").on(
      table.concurrencyGroupId,
      table.scope,
    ),
  ],
);

/**
 * "The run entered node X, on lane L, from visit V". Written once: a rerun
 * marks the visit `superseded` and creates a new one rather than editing it.
 */
export const nodeVisits = appSchema.table(
  "node_visits",
  {
    id: uuid("id").primaryKey(),
    pipelineRunId: uuid("pipeline_run_id")
      .references(() => pipelineRuns.id, { onDelete: "cascade" })
      .notNull(),
    nodeId: text("node_id").notNull(),
    nodeKind: nodeVisitKindEnum("node_kind").notNull(),
    laneId: uuid("lane_id").references((): AnyPgColumn => lanes.id, {
      onDelete: "cascade",
    }),
    fromVisitId: uuid("from_visit_id").references(
      (): AnyPgColumn => nodeVisits.id,
      { onDelete: "cascade" },
    ),
    fromLaneGroupId: uuid("from_lane_group_id").references(
      (): AnyPgColumn => laneGroups.id,
      { onDelete: "cascade" },
    ),
    transitionJson: jsonb("transition").notNull(),
    routingJson: jsonb("routing_json"),
    status: nodeVisitStatusEnum("status").notNull(),
    // The run attempt that created the visit.
    attemptNumber: integer("attempt_number").notNull().default(1),
    // The run attempt that superseded the visit, and its status until then;
    // null on visits superseded before attempts were recorded.
    supersededInAttempt: integer("superseded_in_attempt"),
    statusBeforeSuperseded: nodeVisitStatusEnum("status_before_superseded"),
    inputJson: jsonb("input_json").notNull(),
    // The step visit's Task, set when the visit queues its first run.
    // NO ACTION, not RESTRICT, so a run's visits and its step Tasks (which
    // cascade from the run) can be deleted in one statement.
    taskId: uuid("task_id").references(() => tasks.id, {
      onDelete: "no action",
    }),
    // A keyed step visit's conversation, set when the visit is entered. A
    // visit with this set and no Task is held: it waits for the
    // conversation's turn.
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    resultJson: jsonb("result_json"),
    errorJson: jsonb("error_json"),
    createdByUserId: uuid("created_by_user_id"),
    resolvedByUserId: uuid("resolved_by_user_id"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    schemaVersion: integer("schema_version").notNull(),
  },
  (table) => [
    check("node_visits_schema_version_check", sql`${table.schemaVersion} >= 1`),
    index("node_visits_pipeline_run_id_idx").on(table.pipelineRunId),
    index("node_visits_pipeline_run_node_id_idx").on(
      table.pipelineRunId,
      table.nodeId,
    ),
    uniqueIndex("node_visits_task_id_unique").on(table.taskId),
    index("node_visits_conversation_id_idx").on(table.conversationId),
  ],
);

/**
 * A question a visit is waiting on. The question owns its text (`body`) and
 * answer (`answer_body`); on a run with a work item it is also mirrored as a
 * work item comment (`comment_id`).
 */
export const nodeVisitQuestions = appSchema.table(
  "node_visit_questions",
  {
    id: uuid("id").primaryKey(),
    pipelineRunId: uuid("pipeline_run_id")
      .references(() => pipelineRuns.id, { onDelete: "cascade" })
      .notNull(),
    visitId: uuid("visit_id")
      .references(() => nodeVisits.id, { onDelete: "cascade" })
      .notNull(),
    commentId: uuid("comment_id").references(() => workItemComments.id, {
      onDelete: "cascade",
    }),
    body: text("body").notNull(),
    answerBody: text("answer_body"),
    status: nodeVisitQuestionStatusEnum("status").notNull(),
    answerCommentId: uuid("answer_comment_id").references(
      () => workItemComments.id,
      { onDelete: "set null" },
    ),
    answeredByUserId: uuid("answered_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("node_visit_questions_comment_id_unique").on(table.commentId),
    index("node_visit_questions_visit_id_idx").on(table.visitId),
    index("node_visit_questions_pipeline_run_id_idx").on(table.pipelineRunId),
  ],
);

export const githubInstallations = appSchema.table(
  "github_installations",
  {
    id: uuid("id").primaryKey(),
    installationId: text("installation_id").notNull(),
    accountLogin: text("account_login"),
    accountType: text("account_type"),
    targetType: text("target_type"),
    selectedRepositoriesJson: jsonb("selected_repositories_json"),
    grantsJson: jsonb("grants_json"),
    schemaVersion: integer("schema_version").notNull(),
    installedByUserId: uuid("installed_by_user_id"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex("github_installations_installation_id_unique").on(
      table.installationId,
    ),
    check(
      "github_installations_schema_version_check",
      sql`${table.schemaVersion} >= 1`,
    ),
    index("github_installations_installed_by_user_id_idx").on(
      table.installedByUserId,
    ),
  ],
);

export const slackInstallationStatusEnum = pgEnum("slack_installation_status", [
  "active",
  "revoked",
]);

/**
 * One row per Slack workspace the app is installed in, shared by every
 * project connected to it. The bot token is stored only encrypted; AAD binds
 * it to the row's `id` and `credential_version`. A revoked installation has
 * no token.
 */
export const slackInstallations = appSchema.table(
  "slack_installations",
  {
    id: uuid("id").primaryKey(),
    teamId: text("team_id").notNull(),
    teamName: text("team_name"),
    botUserId: text("bot_user_id").notNull(),
    appId: text("app_id").notNull(),
    scopes: text("scopes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    botTokenCiphertext: bytea("bot_token_ciphertext"),
    botTokenIv: bytea("bot_token_iv"),
    botTokenAuthTag: bytea("bot_token_auth_tag"),
    botTokenKeyVersion: integer("bot_token_key_version"),
    credentialVersion: integer("credential_version").notNull().default(1),
    installedByUserId: uuid("installed_by_user_id"),
    status: slackInstallationStatusEnum("status").notNull().default("active"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex("slack_installations_team_id_unique").on(table.teamId),
    check(
      "slack_installations_token_shape_check",
      sql`(${table.status} = 'active' and num_nonnulls(${table.botTokenCiphertext}, ${table.botTokenIv}, ${table.botTokenAuthTag}, ${table.botTokenKeyVersion}) = 4)
        or (${table.status} = 'revoked' and num_nonnulls(${table.botTokenCiphertext}, ${table.botTokenIv}, ${table.botTokenAuthTag}, ${table.botTokenKeyVersion}) = 0)`,
    ),
  ],
);

/**
 * The `state` nonces of Slack installs that reached the callback, so each
 * signed state is used once. Rows past `expires_at` may be pruned.
 */
export const slackInstallStateNonces = appSchema.table(
  "slack_install_state_nonces",
  {
    nonce: text("nonce").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAtColumn(),
  },
  (table) => [
    index("slack_install_state_nonces_expires_at_idx").on(table.expiresAt),
  ],
);

export const projectIntegrationStatusEnum = pgEnum(
  "project_integration_status",
  ["active", "paused", "error"],
);

export const projectIntegrationKindEnum = pgEnum("project_integration_kind", [
  "github_app",
  "github_token",
  "bitbucket",
  "jira",
  "slack",
]);

export const projectIntegrations = appSchema.table(
  "project_integrations",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    kind: projectIntegrationKindEnum("kind").notNull(),
    installationId: text("installation_id"),
    slackInstallationId: uuid("slack_installation_id").references(
      () => slackInstallations.id,
      { onDelete: "restrict" },
    ),
    externalScopeJson: jsonb("external_scope_json").notNull(),
    schemaVersion: integer("schema_version").notNull(),
    status: projectIntegrationStatusEnum("status").notNull().default("active"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    lastError: text("last_error"),
    firstSyncHorizonDays: integer("first_sync_horizon_days"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex("project_integrations_project_github_app_install_unique")
      .on(table.projectId, table.installationId)
      .where(sql`${table.kind} = 'github_app'`),
    index("project_integrations_project_id_idx").on(table.projectId),
    index("project_integrations_installation_id_idx").on(table.installationId),
    index("project_integrations_slack_installation_id_idx").on(
      table.slackInstallationId,
    ),
    check(
      "project_integrations_schema_version_check",
      sql`${table.schemaVersion} >= 1`,
    ),
    check(
      "project_integrations_kind_installation_check",
      sql`(${table.kind} = 'github_app') = (${table.installationId} IS NOT NULL) AND (${table.kind}::text = 'slack') = (${table.slackInstallationId} IS NOT NULL)`,
    ),
  ],
);

export const inboundEventStatusEnum = pgEnum("inbound_event_status", [
  "received",
  "processed",
  "failed",
]);

/**
 * Durable inbound deliveries, deduplicated per source before acknowledging
 * receipt. Source-local payload versions are read through the shared reader;
 * per-project outcomes live in inbound_event_dispatches.
 */
export const inboundEvents = appSchema.table(
  "inbound_events",
  {
    id: uuid("id").primaryKey(),
    source: text("source").notNull(),
    externalId: text("external_id").notNull(),
    type: text("type").notNull(),
    schemaVersion: integer("schema_version").notNull(),
    payloadJson: jsonb("payload_json").notNull(),
    status: inboundEventStatusEnum("status").notNull().default("received"),
    reason: text("reason"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("inbound_events_source_external_id_unique").on(
      table.source,
      table.externalId,
    ),
    index("inbound_events_received_idx")
      .on(table.receivedAt)
      .where(sql`${table.status} = 'received'`),
    index("inbound_events_received_at_idx").on(table.receivedAt),
    check(
      "inbound_events_schema_version_check",
      sql`${table.schemaVersion} >= 1`,
    ),
  ],
);

export const inboundEventDispatches = appSchema.table(
  "inbound_event_dispatches",
  {
    id: uuid("id").primaryKey(),
    inboundEventId: uuid("inbound_event_id")
      .notNull()
      .references(() => inboundEvents.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    automationId: uuid("automation_id").references(() => automations.id, {
      onDelete: "set null",
    }),
    ruleKey: text("rule_key"),
    outcome: text("outcome")
      .$type<"started" | "held" | "skipped" | "failed">()
      .notNull(),
    reason: text("reason"),
    taskId: uuid("task_id").references(() => tasks.id, {
      onDelete: "set null",
    }),
    pipelineRunId: uuid("pipeline_run_id").references(() => pipelineRuns.id, {
      onDelete: "set null",
    }),
    turnId: uuid("turn_id").references(() => standaloneConversationTurns.id, {
      onDelete: "set null",
    }),
    createdAt: createdAtColumn(),
  },
  (table) => [
    index("inbound_event_dispatches_event_idx").on(table.inboundEventId),
  ],
);

export const projectInvites = appSchema.table(
  "project_invites",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    email: text("email"),
    role: text("role").notNull(),
    restriction: text("restriction").notNull(),
    tokenHash: text("token_hash").notNull(),
    invitedByUserId: uuid("invited_by_user_id").notNull(),
    status: text("status").notNull().default("pending"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedByUserId: uuid("accepted_by_user_id"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index("project_invites_project_id_idx").on(table.projectId),
    index("project_invites_project_email_status_idx").on(
      table.projectId,
      table.email,
      table.status,
    ),
    index("project_invites_project_restriction_status_idx").on(
      table.projectId,
      table.restriction,
      table.status,
    ),
    uniqueIndex("project_invites_token_hash_unique").on(table.tokenHash),
  ],
);

export const usageMeters = appSchema.table(
  "usage_meters",
  {
    // Owning organization (tenancy/billing boundary). References
    // `identity.organization.id` by uuid value WITHOUT a cross-schema FK, the
    // same convention used for `project_memberships.user_id`.
    orgId: uuid("org_id").notNull(),
    // Calendar billing period, "YYYY-MM".
    period: text("period").notNull(),
    planId: text("plan_id").notNull(),
    writes: bigint("writes", { mode: "number" }).notNull().default(0),
    reads: bigint("reads", { mode: "number" }).notNull().default(0),
    // Byte counter mirrors `task_runs.log_archive_size_bytes`:
    // bigint with `mode: "number"`, so it surfaces as a JS number.
    storageBytes: bigint("storage_bytes", { mode: "number" })
      .notNull()
      .default(0),
    signalTokens: bigint("signal_tokens", { mode: "number" })
      .notNull()
      .default(0),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex("usage_meters_org_period_unique").on(table.orgId, table.period),
    index("usage_meters_org_id_idx").on(table.orgId),
  ],
);

export const secretKindEnum = pgEnum("secret_kind", [
  "jira_api_key",
  "github_token",
  "bitbucket_api_token",
  "project_secret",
  "user_secret",
]);

export const secretValueKindEnum = pgEnum("secret_value_kind", ["static"]);

// A secret is owned by exactly one of a user or a project. `owner_user_id`
// references `identity.user.id` by value without a cross-schema FK, like
// `project_memberships.user_id`; `owner_project_id` cascades with its project.
// `updated_by_user_id` (who last created, renamed or replaced it) references
// `identity.user.id` by value the same way.
// `metadata_json` is per-kind, non-secret metadata; the secret material lives
// only in the encrypted `ciphertext`/`iv`/`auth_tag` columns.
// `send_to_workers` marks a project secret as deliverable to workers; only a
// `project_secret` may set it.
export const secrets = appSchema.table(
  "secrets",
  {
    id: uuid("id").primaryKey(),
    ownerUserId: uuid("owner_user_id"),
    ownerProjectId: uuid("owner_project_id").references(() => projects.id, {
      onDelete: "cascade",
    }),
    kind: secretKindEnum("kind").notNull(),
    valueKind: secretValueKindEnum("value_kind").notNull().default("static"),
    name: text("name").notNull(),
    metadataJson: jsonb("metadata_json").notNull(),
    schemaVersion: integer("schema_version").notNull(),
    ciphertext: bytea("ciphertext").notNull(),
    iv: bytea("iv").notNull(),
    authTag: bytea("auth_tag").notNull(),
    keyVersion: integer("key_version").notNull(),
    lastFour: text("last_four").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    updatedByUserId: uuid("updated_by_user_id"),
    sendToWorkers: boolean("send_to_workers").notNull().default(false),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index("secrets_owner_user_id_idx").on(table.ownerUserId),
    uniqueIndex("secrets_owner_user_kind_name_unique").on(
      table.ownerUserId,
      table.kind,
      table.name,
    ),
    uniqueIndex("secrets_owner_project_name_unique").on(
      table.ownerProjectId,
      table.name,
    ),
    check(
      "secrets_exactly_one_owner_check",
      sql`num_nonnulls(${table.ownerUserId}, ${table.ownerProjectId}) = 1`,
    ),
    check("secrets_schema_version_check", sql`${table.schemaVersion} >= 1`),
    check(
      "secrets_send_to_workers_kind_check",
      sql`${table.kind} = 'project_secret' or ${table.sendToWorkers} = false`,
    ),
  ],
);

// One row per project secret per delivery to a worker, written with the
// reveal. `secret_name` is the name at delivery time. `user_id` (the claiming
// user) references `identity.user.id` by value; `machine_id` is the claim's
// `machines.machine_id` of that user, by value, null when the worker sent none.
export const secretDeliveries = appSchema.table(
  "secret_deliveries",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    secretId: uuid("secret_id")
      .references(() => secrets.id, { onDelete: "cascade" })
      .notNull(),
    secretName: text("secret_name").notNull(),
    taskRunId: uuid("task_run_id")
      .references(() => taskRuns.id, { onDelete: "cascade" })
      .notNull(),
    userId: uuid("user_id").notNull(),
    machineId: text("machine_id"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("secret_deliveries_secret_id_delivered_at_idx").on(
      table.secretId,
      table.deliveredAt.desc(),
    ),
    index("secret_deliveries_delivered_at_idx").on(table.deliveredAt),
  ],
);

export const managedConnectionStateEnum = pgEnum("managed_connection_state", [
  "disconnected",
  "connecting",
  "awaiting_confirmation",
  "ready",
  "ready_with_pending_reconnect",
  "reconnect_required",
]);

export const managedOAuthAttemptKindEnum = pgEnum(
  "managed_oauth_attempt_kind",
  ["connect", "reconnect"],
);

export const managedOAuthAttemptStatusEnum = pgEnum(
  "managed_oauth_attempt_status",
  ["pending", "exchanging", "succeeded", "failed", "expired", "cancelled"],
);

export const managedConnectionEventTypeEnum = pgEnum(
  "managed_connection_event_type",
  [
    "connect_started",
    "reconnect_started",
    "attempt_failed",
    "candidate_attached",
    "candidate_confirmed",
    "candidate_cancelled",
    "candidate_expired",
    "reconnect_required",
    "disconnected",
    "revocation_attempted",
    "refresh_succeeded",
    "refresh_failed",
    "refresh_claim_recovered",
    "launch_registered",
    "authority_lost",
    "key_saved",
    "key_rejected",
  ],
);

export const managedConnectionKindEnum = pgEnum("managed_connection_kind", [
  "mcp",
  "http",
]);

export const managedLaunchConnectionStateEnum = pgEnum(
  "managed_launch_connection_state",
  ["open", "closed"],
);

export const managedLaunchServedByEnum = pgEnum("managed_launch_served_by", [
  "connection",
  "github_app",
]);

export const managedRevocationOutcomeEnum = pgEnum(
  "managed_revocation_outcome",
  ["accepted", "failed", "unconfirmed"],
);

// A project's link to a hosted MCP server (ADR 0013). The row owns its server
// (`resource`, `issuer_origin`, `client_registration`, and for a `supplied`
// client exactly its `supplied_client_id` and `supplied_redirect_uri`, plus
// the `discovery` overrides it needs, `{}` for none); `preset` only records
// which catalog entry filled it in. One per name and one per MCP URL per
// project. `version` is the compare-and-set counter every transition bumps;
// `generation` only moves when the grant it serves changes. The row outlives
// a disconnect as a tombstone so its UUID never rebinds to another account.
// `connected_by_user_id` references `identity.user.id` by value, like
// `secrets.updated_by_user_id`. `method` is the connector's sign-in method id
// (`oauth` for every OAuth connection); a key connection (ADR 0035) holds
// `key_fields`, references to secrets, never values, and no grant; a custom
// key connection (no preset) also holds its `key_headers` templates. An
// `http` connection (ADR 0040) is a plain HTTP API the relay serves as MCP:
// it holds its `http_definition`, keeps the definition's `baseUrl` in
// `resource`, and signs in with a key (no issuer or client registration) or
// with OAuth 2 (its `http_definition.oauth` settings; `issuer_origin` is the
// authorization URL's origin, `client_registration` is `confidential` and
// there are no key fields). Only MCP rows are unique per URL; HTTP
// connections may share a base URL.
export const managedMcpConnections = appSchema.table(
  "managed_mcp_connections",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    name: text("name").notNull(),
    label: text("label").notNull(),
    kind: managedConnectionKindEnum("kind").notNull().default("mcp"),
    resource: text("resource").notNull(),
    issuerOrigin: text("issuer_origin"),
    clientRegistration: text("client_registration"),
    httpDefinition: jsonb("http_definition"),
    suppliedClientId: text("supplied_client_id"),
    suppliedRedirectUri: text("supplied_redirect_uri"),
    discovery: jsonb("discovery").notNull().default({}),
    scopes: text("scopes").array(),
    preset: text("preset"),
    projectConnectorId: uuid("project_connector_id").references(
      (): AnyPgColumn => projectConnectors.id,
      { onDelete: "set null" },
    ),
    method: text("method").notNull().default("oauth"),
    optionChoices: jsonb("option_choices").notNull().default({}),
    keyFields: jsonb("key_fields"),
    keyHeaders: jsonb("key_headers"),
    schemaVersion: integer("schema_version").notNull(),
    state: managedConnectionStateEnum("state").notNull(),
    reasonCode: text("reason_code"),
    generation: integer("generation").notNull().default(0),
    version: integer("version").notNull().default(0),
    activeGrantId: uuid("active_grant_id").references(
      (): AnyPgColumn => managedOAuthGrants.id,
    ),
    candidateGrantId: uuid("candidate_grant_id").references(
      (): AnyPgColumn => managedOAuthGrants.id,
    ),
    connectedByUserId: uuid("connected_by_user_id"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex("managed_mcp_connections_project_name_unique").on(
      table.projectId,
      table.name,
    ),
    uniqueIndex("managed_mcp_connections_project_resource_unique")
      .on(table.projectId, table.resource)
      .where(sql`${table.kind} = 'mcp'`),
    index("managed_mcp_connections_project_connector_id_idx").on(
      table.projectConnectorId,
    ),
    check(
      "managed_mcp_connections_source_check",
      sql`not (${table.preset} is not null and ${table.projectConnectorId} is not null)`,
    ),
    check(
      "managed_mcp_connections_kind_shape_check",
      sql`(${table.kind} = 'mcp' and ${table.issuerOrigin} is not null and ${table.clientRegistration} is not null and ${table.httpDefinition} is null)
        or (${table.kind} = 'http' and ${table.issuerOrigin} is null and ${table.clientRegistration} is null and ${table.suppliedClientId} is null and ${table.suppliedRedirectUri} is null and ${table.httpDefinition} is not null)
        or (${table.kind} = 'http' and ${table.issuerOrigin} is not null and ${table.clientRegistration} = 'confidential' and ${table.suppliedClientId} is null and ${table.suppliedRedirectUri} is null and ${table.httpDefinition} is not null and ${table.keyFields} is null)`,
    ),
    check(
      "managed_mcp_connections_schema_version_check",
      sql`${table.schemaVersion} >= 1`,
    ),
    check(
      "managed_mcp_connections_state_shape_check",
      sql`(${table.state} = 'disconnected' and ${table.activeGrantId} is null and ${table.candidateGrantId} is null and ${table.connectedByUserId} is null)
        or (${table.state} = 'connecting' and ${table.activeGrantId} is null and ${table.candidateGrantId} is null and ${table.connectedByUserId} is null and ${table.reasonCode} is null)
        or (${table.state} = 'awaiting_confirmation' and ${table.activeGrantId} is null and ${table.candidateGrantId} is not null and ${table.connectedByUserId} is null and ${table.reasonCode} is null)
        or (${table.state} = 'ready' and ${table.activeGrantId} is not null and ${table.candidateGrantId} is null and ${table.connectedByUserId} is not null and ${table.reasonCode} is null)
        or (${table.state} = 'ready_with_pending_reconnect' and ${table.activeGrantId} is not null and ${table.candidateGrantId} is not null and ${table.connectedByUserId} is not null and ${table.reasonCode} is null)
        or (${table.state} = 'reconnect_required' and ${table.activeGrantId} is not null and ${table.connectedByUserId} is not null and ${table.reasonCode} is not null)
        or (${table.state} = 'ready' and ${table.keyFields} is not null and ${table.activeGrantId} is null and ${table.candidateGrantId} is null and ${table.connectedByUserId} is not null and ${table.reasonCode} is null)
        or (${table.state} = 'reconnect_required' and ${table.keyFields} is not null and ${table.activeGrantId} is null and ${table.candidateGrantId} is null and ${table.connectedByUserId} is not null and ${table.reasonCode} is not null)`,
    ),
    check(
      "managed_mcp_connections_key_fields_shape_check",
      sql`(${table.keyHeaders} is null or ${table.keyFields} is not null) and (${table.keyFields} is null or (${table.activeGrantId} is null and ${table.candidateGrantId} is null and ${table.state} in ('ready', 'reconnect_required')))`,
    ),
    check(
      "managed_mcp_connections_counters_check",
      sql`${table.generation} >= 0 and ${table.version} >= 0`,
    ),
    check(
      "managed_mcp_connections_supplied_client_check",
      sql`(${table.clientRegistration} = 'supplied' and ${table.suppliedClientId} is not null and ${table.suppliedRedirectUri} is not null)
        or (${table.clientRegistration} <> 'supplied' and ${table.suppliedClientId} is null and ${table.suppliedRedirectUri} is null)`,
    ),
  ],
);

// A connector a project's builder files define, as the last push sent it
// (ADR 0041). `definition` is the connector minus its tool catalog;
// `content_hash` is the sha256 of its canonical JSON, so a push that sends
// the same definition leaves the row alone. A connector a later push no
// longer contains keeps its row with `orphaned_at` set, so a connection to
// it doesn't break. `pushed_by_user_id` references `identity.user.id` by
// value, like `created_by_user_id` elsewhere.
export const projectConnectors = appSchema.table(
  "project_connectors",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    connectorId: text("connector_id").notNull(),
    definition: jsonb("definition").notNull(),
    schemaVersion: integer("schema_version").notNull(),
    contentHash: text("content_hash").notNull(),
    pushedAt: timestamp("pushed_at", { withTimezone: true }).notNull(),
    pushedByUserId: uuid("pushed_by_user_id").notNull(),
    orphanedAt: timestamp("orphaned_at", { withTimezone: true }),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex("project_connectors_project_connector_unique").on(
      table.projectId,
      table.connectorId,
    ),
    check(
      "project_connectors_schema_version_check",
      sql`${table.schemaVersion} >= 1`,
    ),
  ],
);

// The tokens and identity a provider issued to a managed connection. Both are
// encrypted with `SecretCipher` under their own AAD (`managed-grant-aad.ts`).
// The credential columns are cleared when the grant is retired; the identity
// stays until the row is swept 30 days later. `client_id` is copied from
// config so a later change can be detected.
export const managedOAuthGrants = appSchema.table(
  "managed_oauth_grants",
  {
    id: uuid("id").primaryKey(),
    connectionId: uuid("connection_id")
      .references((): AnyPgColumn => managedMcpConnections.id, {
        onDelete: "cascade",
      })
      .notNull(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    clientId: text("client_id").notNull(),
    issuer: text("issuer").notNull(),
    resource: text("resource").notNull(),
    credentialVersion: integer("credential_version").notNull().default(1),
    credentialsCiphertext: bytea("credentials_ciphertext"),
    credentialsIv: bytea("credentials_iv"),
    credentialsAuthTag: bytea("credentials_auth_tag"),
    credentialsKeyVersion: integer("credentials_key_version"),
    identityCiphertext: bytea("identity_ciphertext").notNull(),
    identityIv: bytea("identity_iv").notNull(),
    identityAuthTag: bytea("identity_auth_tag").notNull(),
    identityKeyVersion: integer("identity_key_version").notNull(),
    grantedScopes: text("granted_scopes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    authorizedAt: timestamp("authorized_at", { withTimezone: true }).notNull(),
    reconnectBy: timestamp("reconnect_by", { withTimezone: true }).notNull(),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    refreshClaimId: uuid("refresh_claim_id"),
    refreshClaimedAt: timestamp("refresh_claimed_at", { withTimezone: true }),
    createdByUserId: uuid("created_by_user_id").notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index("managed_oauth_grants_connection_id_idx").on(table.connectionId),
    check(
      "managed_oauth_grants_refresh_claim_shape_check",
      sql`num_nonnulls(${table.refreshClaimId}, ${table.refreshClaimedAt}) in (0, 2)
        and (${table.retiredAt} is null or ${table.refreshClaimId} is null)`,
    ),
    index("managed_oauth_grants_retired_at_idx").on(table.retiredAt),
    check(
      "managed_oauth_grants_credentials_shape_check",
      sql`(${table.retiredAt} is null and num_nonnulls(${table.credentialsCiphertext}, ${table.credentialsIv}, ${table.credentialsAuthTag}, ${table.credentialsKeyVersion}) = 4)
        or (${table.retiredAt} is not null and num_nonnulls(${table.credentialsCiphertext}, ${table.credentialsIv}, ${table.credentialsAuthTag}, ${table.credentialsKeyVersion}) = 0)`,
    ),
  ],
);

// The OAuth clients Scarn registered by dynamic client registration (RFC
// 7591), one live client per authorization server and redirect URI. Keyed by
// issuer, not connection or preset, so every connection to one authorization
// server shares it. `stale_at` is set when the server stops recognising the
// client (`invalid_client`); the next connect registers a new one. Public
// clients only: no secret is ever stored.
export const managedOAuthClients = appSchema.table(
  "managed_oauth_clients",
  {
    id: uuid("id").primaryKey(),
    issuer: text("issuer").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    clientId: text("client_id").notNull(),
    registeredAt: timestamp("registered_at", { withTimezone: true }).notNull(),
    staleAt: timestamp("stale_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("managed_oauth_clients_issuer_redirect_uri_live_unique")
      .on(table.issuer, table.redirectUri)
      .where(sql`${table.staleAt} IS NULL`),
  ],
);

// The confidential OAuth clients Scarn's operator set, one per connector id
// (plan decision 12 of `docs/plans/connectors-and-connections.md`, amending
// ADR 0013 decision 44). The client secret is encrypted with the
// `SecretCipher`, its AAD naming the connector and client ID. Written only
// by the operator's CLI, never by a route.
export const managedOAuthConfidentialClients = appSchema.table(
  "managed_oauth_confidential_clients",
  {
    connectorId: text("connector_id").primaryKey(),
    clientId: text("client_id").notNull(),
    secretCiphertext: bytea("secret_ciphertext").notNull(),
    secretIv: bytea("secret_iv").notNull(),
    secretAuthTag: bytea("secret_auth_tag").notNull(),
    secretKeyVersion: integer("secret_key_version").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
);

// One trip through the provider's OAuth consent. `completion` says who
// finishes it: a `server_callback` attempt is bound to the browser session
// that started it, a `loopback` attempt to a secret held by the CLI. Only
// digests of `state` and of that binding are stored. The PKCE verifier is
// encrypted and cleared once the attempt leaves `pending`/`exchanging`.
// `actor_user_id` references `identity.user.id` by value.
export const managedOAuthAttempts = appSchema.table(
  "managed_oauth_attempts",
  {
    id: uuid("id").primaryKey(),
    connectionId: uuid("connection_id")
      .references(() => managedMcpConnections.id, { onDelete: "cascade" })
      .notNull(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    kind: managedOAuthAttemptKindEnum("kind").notNull(),
    expectedGeneration: integer("expected_generation").notNull(),
    actorUserId: uuid("actor_user_id").notNull(),
    completion: text("completion").notNull().default("server_callback"),
    browserSessionDigest: text("browser_session_digest"),
    completionSecretDigest: text("completion_secret_digest"),
    stateDigest: text("state_digest").notNull(),
    pkceVerifierCiphertext: bytea("pkce_verifier_ciphertext"),
    pkceVerifierIv: bytea("pkce_verifier_iv"),
    pkceVerifierAuthTag: bytea("pkce_verifier_auth_tag"),
    pkceVerifierKeyVersion: integer("pkce_verifier_key_version"),
    clientId: text("client_id").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    requestedScopes: text("requested_scopes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    status: managedOAuthAttemptStatusEnum("status").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    candidateGrantId: uuid("candidate_grant_id").references(
      () => managedOAuthGrants.id,
      { onDelete: "set null" },
    ),
    failureCode: text("failure_code"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex("managed_oauth_attempts_state_digest_unique").on(
      table.stateDigest,
    ),
    index("managed_oauth_attempts_connection_id_idx").on(table.connectionId),
    index("managed_oauth_attempts_expires_at_idx").on(table.expiresAt),
    check(
      "managed_oauth_attempts_verifier_shape_check",
      sql`(${table.status} in ('pending', 'exchanging') and num_nonnulls(${table.pkceVerifierCiphertext}, ${table.pkceVerifierIv}, ${table.pkceVerifierAuthTag}, ${table.pkceVerifierKeyVersion}) = 4)
        or (${table.status} not in ('pending', 'exchanging') and num_nonnulls(${table.pkceVerifierCiphertext}, ${table.pkceVerifierIv}, ${table.pkceVerifierAuthTag}, ${table.pkceVerifierKeyVersion}) = 0)`,
    ),
    check(
      "managed_oauth_attempts_failure_code_check",
      sql`(${table.status} = 'failed') = (${table.failureCode} is not null)`,
    ),
    check(
      "managed_oauth_attempts_completion_check",
      sql`(${table.completion} = 'server_callback' and ${table.browserSessionDigest} is not null and ${table.completionSecretDigest} is null)
        or (${table.completion} = 'loopback' and ${table.browserSessionDigest} is null and ${table.completionSecretDigest} is not null)`,
    ),
  ],
);

// One connection a managed launch may use (ADR 0013, Relay). Pins the
// connection's generation and serving grant at registration; `grant_id` is a
// value, not a foreign key, so a retired or swept grant leaves the pin behind
// to fail the authority check. A key connection pins no grant (null). Only digests of the relay capability, the
// claim token and the provider's MCP session ID are stored. An App-served
// row (`served_by = 'github_app'`, ADR 0043) pins no connection: its calls
// are served by the project's GitHub App, so `connection_id` is null and
// `generation` is 0.
export const managedMcpLaunchConnections = appSchema.table(
  "managed_mcp_launch_connections",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    taskRunId: uuid("task_run_id")
      .references(() => taskRuns.id, { onDelete: "cascade" })
      .notNull(),
    claimTokenDigest: bytea("claim_token_digest").notNull(),
    entryKey: text("entry_key").notNull(),
    servedBy: managedLaunchServedByEnum("served_by")
      .notNull()
      .default("connection"),
    connectionId: uuid("connection_id").references(
      () => managedMcpConnections.id,
      { onDelete: "cascade" },
    ),
    generation: integer("generation").notNull(),
    grantId: uuid("grant_id"),
    capabilityDigest: bytea("capability_digest").notNull(),
    mcpSessionIdDigest: bytea("mcp_session_id_digest"),
    state: managedLaunchConnectionStateEnum("state").notNull(),
    createdAt: createdAtColumn(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("managed_mcp_launch_connections_capability_digest_unique").on(
      table.capabilityDigest,
    ),
    uniqueIndex("managed_mcp_launch_connections_run_claim_entry_unique").on(
      table.taskRunId,
      table.claimTokenDigest,
      table.entryKey,
    ),
    index("managed_mcp_launch_connections_task_run_state_idx").on(
      table.taskRunId,
      table.state,
    ),
    index("managed_mcp_launch_connections_connection_id_idx").on(
      table.connectionId,
    ),
    check(
      "managed_mcp_launch_connections_closed_shape_check",
      sql`(${table.state} = 'closed') = (${table.closedAt} is not null)`,
    ),
    check(
      "managed_mcp_launch_connections_generation_check",
      sql`${table.generation} >= 0`,
    ),
    check(
      "managed_mcp_launch_connections_served_by_check",
      sql`(${table.servedBy} = 'connection') = (${table.connectionId} is not null)`,
    ),
  ],
);

// One relayed call, leased until `deadline_at` (ADR 0013, Relay). Deleted
// when the call ends; a row still present past its deadline is an unknown
// operation the authority fence fails the run for.
export const managedMcpOperations = appSchema.table(
  "managed_mcp_operations",
  {
    id: uuid("id").primaryKey(),
    launchConnectionId: uuid("launch_connection_id")
      .references(() => managedMcpLaunchConnections.id, {
        onDelete: "cascade",
      })
      .notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    deadlineAt: timestamp("deadline_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("managed_mcp_operations_launch_connection_id_idx").on(
      table.launchConnectionId,
    ),
    check(
      "managed_mcp_operations_deadline_check",
      sql`${table.deadlineAt} > ${table.startedAt}`,
    ),
  ],
);

// Audit trail for managed connections, kept 30 days. Never holds credentials,
// identity values, relay capabilities or MCP session IDs. `actor_user_id`
// references `identity.user.id` by value and is nullable so the actor can be
// unlinked. `task_run_id` names the run on launch events, by value so the
// trail outlives the run.
export const managedConnectionEvents = appSchema.table(
  "managed_connection_events",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    connectionId: uuid("connection_id")
      .references(() => managedMcpConnections.id, { onDelete: "cascade" })
      .notNull(),
    actorUserId: uuid("actor_user_id"),
    taskRunId: uuid("task_run_id"),
    type: managedConnectionEventTypeEnum("type").notNull(),
    generation: integer("generation").notNull(),
    reasonCode: text("reason_code"),
    revocationOutcome: managedRevocationOutcomeEnum("revocation_outcome"),
    sameIdentityAsActive: boolean("same_identity_as_active"),
    createdAt: createdAtColumn(),
  },
  (table) => [
    index("managed_connection_events_connection_id_idx").on(table.connectionId),
    index("managed_connection_events_created_at_idx").on(table.createdAt),
  ],
);

// Messages to outside services, written in the transaction that causes them
// and sent after commit (ADR 0021). `topic` names the handler that sends the
// message; `schema_version` is that topic's version for both `payload_json`
// and `result_json`, read through the topic's stored readers.
export const outboxMessages = appSchema.table(
  "outbox_messages",
  {
    id: uuid("id").primaryKey(),
    topic: text("topic").notNull(),
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "cascade",
    }),
    schemaVersion: integer("schema_version").notNull(),
    payloadJson: jsonb("payload_json").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    orderingKey: text("ordering_key"),
    status: outboxMessageStatusEnum("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", {
      withTimezone: true,
    }).notNull(),
    claimedUntil: timestamp("claimed_until", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastErrorCode: text("last_error_code"),
    lastErrorMessage: text("last_error_message"),
    resultJson: jsonb("result_json"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("outbox_messages_topic_dedupe_key_unique").on(
      table.topic,
      table.dedupeKey,
    ),
    index("outbox_messages_status_next_attempt_at_idx").on(
      table.status,
      table.nextAttemptAt,
    ),
    index("outbox_messages_ordering_key_created_at_idx")
      .on(table.orderingKey, table.createdAt)
      .where(sql`${table.orderingKey} IS NOT NULL`),
    index("outbox_messages_project_id_idx").on(table.projectId),
    check(
      "outbox_messages_schema_version_check",
      sql`${table.schemaVersion} >= 1`,
    ),
    check("outbox_messages_attempts_check", sql`${table.attempts} >= 0`),
  ],
);

/**
 * A user's CLI install (ADR 0028). `machine_id` is a random id the CLI keeps
 * in `~/.scarn/config.jsonc`; the row is written when a worker on it asks for
 * a work-signal token. `user_id` references `identity.user.id` by value, with
 * no cross-schema FK. `providers_json` holds AI provider names only, never
 * credentials; see `machine-providers-stored.ts`.
 */
export const machines = appSchema.table(
  "machines",
  {
    userId: uuid("user_id").notNull(),
    machineId: text("machine_id").notNull(),
    name: text("name").notNull(),
    cliVersion: text("cli_version"),
    providersJson: jsonb("providers_json").notNull(),
    schemaVersion: integer("schema_version").notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.machineId] }),
    check("machines_schema_version_check", sql`${table.schemaVersion} >= 1`),
  ],
);

/**
 * The projects a machine works on. Linked when the machine is issued a
 * work-signal token for the project; `last_polled_at` is when it last polled
 * the project's claim route (null until it does), written at most once a
 * minute. `connector_overrides_json` is the machine overrides the machine
 * last reported for the project with a token request.
 */
export const machineProjects = appSchema.table(
  "machine_projects",
  {
    userId: uuid("user_id").notNull(),
    machineId: text("machine_id").notNull(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    lastPolledAt: timestamp("last_polled_at", { withTimezone: true }),
    /**
     * The machine overrides the machine's `.scarn/.env` for this project
     * serves (names only, never values); null until a worker reports them.
     */
    connectorOverridesJson: jsonb("connector_overrides_json"),
    createdAt: createdAtColumn(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.machineId, table.projectId] }),
    foreignKey({
      name: "machine_projects_machine_fk",
      columns: [table.userId, table.machineId],
      foreignColumns: [machines.userId, machines.machineId],
    }).onDelete("cascade"),
    index("machine_projects_project_id_idx").on(table.projectId),
  ],
);

/**
 * A project's store: `(project, namespace, key) → JSON value`. `value_json`
 * belongs to the user and Scarn never reads its structure; `size_bytes` is
 * its serialized size. `version` goes up on every write. An entry whose
 * `expires_at` has passed reads as missing until the sweep deletes it. See
 * `docs/adr/0036-project-store.md`.
 */
export const projectStoreEntries = appSchema.table(
  "project_store_entries",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    namespace: text("namespace").notNull(),
    key: text("key").notNull(),
    valueJson: jsonb("value_json").notNull(),
    version: integer("version").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    updatedByUserId: uuid("updated_by_user_id"),
    updatedByTaskRunId: uuid("updated_by_task_run_id").references(
      () => taskRuns.id,
      { onDelete: "set null" },
    ),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex("project_store_entries_project_namespace_key_unique").on(
      table.projectId,
      table.namespace,
      table.key,
    ),
    index("project_store_entries_expires_at_idx")
      .on(table.expiresAt)
      .where(sql`${table.expiresAt} IS NOT NULL`),
    index("project_store_entries_updated_by_task_run_id_idx").on(
      table.updatedByTaskRunId,
    ),
  ],
);

/**
 * A project's Files area: `(project, path) → bytes` in object storage under
 * `object_key`. The id survives moves; `revision` goes up on every write.
 * Folders are derived from paths. See `docs/adr/0037-project-files.md`.
 */
export const projectFiles = appSchema.table(
  "project_files",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    path: text("path").notNull(),
    revision: integer("revision").notNull(),
    objectKey: text("object_key").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    contentType: text("content_type").notNull(),
    kind: text("kind").notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
    updatedByUserId: uuid("updated_by_user_id"),
    updatedByTaskRunId: uuid("updated_by_task_run_id").references(
      () => taskRuns.id,
      { onDelete: "set null" },
    ),
  },
  (table) => [
    uniqueIndex("project_files_project_path_unique").on(
      table.projectId,
      table.path,
    ),
    // `text_pattern_ops` lets a folder's `path LIKE '/folder/%'` use the
    // index whatever the database collation.
    index("project_files_project_path_prefix_idx").on(
      table.projectId,
      table.path.op("text_pattern_ops"),
    ),
    // Trigram index for Files search: `path ILIKE '%q%'`.
    index("project_files_path_trgm_idx").using(
      "gin",
      table.path.op("gin_trgm_ops"),
    ),
    index("project_files_updated_by_task_run_id_idx").on(
      table.updatedByTaskRunId,
    ),
  ],
);

const tsvector = customType<{ data: string; driverData: string }>({
  dataType: () => "tsvector",
});

/**
 * The indexed text of a project file, for Files content search: the first
 * part of a text file's content at `revision`, and its `simple` full-text
 * vector. Keyed by file id, so a move keeps it and a delete cascades. Rows
 * are written after commit by the `project-file.content-index` outbox
 * topic; a file that isn't text, or is too large, has no row.
 */
export const projectFileContents = appSchema.table(
  "project_file_contents",
  {
    fileId: uuid("file_id")
      .primaryKey()
      .references(() => projectFiles.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    revision: integer("revision").notNull(),
    content: text("content").notNull(),
    search: tsvector("search")
      .generatedAlwaysAs(sql`to_tsvector('simple'::regconfig, content)`)
      .notNull(),
    indexedAt: timestamp("indexed_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("project_file_contents_project_id_idx").on(table.projectId),
    index("project_file_contents_search_idx").using("gin", table.search),
  ],
);

/**
 * Presigned file uploads not yet recorded. Recording checks the key against
 * this row; the sweep deletes the objects of rows past `expires_at`.
 * `file_id` is the file the upload will replace or create. The declared
 * size, content type and `if_revision` are what the upload was checked
 * against; recording checks them again.
 */
export const projectFileUploads = appSchema.table(
  "project_file_uploads",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    fileId: uuid("file_id"),
    path: text("path").notNull(),
    objectKey: text("object_key").notNull(),
    contentType: text("content_type"),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull().default(0),
    ifRevision: integer("if_revision"),
    createdByUserId: uuid("created_by_user_id"),
    createdByTaskRunId: uuid("created_by_task_run_id"),
    createdAt: createdAtColumn(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("project_file_uploads_project_id_idx").on(table.projectId),
    index("project_file_uploads_expires_at_idx").on(table.expiresAt),
  ],
);

import { z } from "zod";
import { filesGrantSchema } from "./files-grant";

/** Labels on a work item: at most 50, each trimmed, non-empty and at most 200 chars. */
export const labelsSchema = z.array(z.string().trim().min(1).max(200)).max(50);

/**
 * What a Task's agent may do, action by action. A grant names its resource,
 * an action on it and the scope it covers:
 *
 * - `self`: the Task's own work item.
 * - `children`: its children, existing or created earlier in the same run.
 * - `project`: any work item in the Task's project. Only `read`, `create` and
 *   `update` accept it, and `update` on `project` only on `code` steps.
 *
 * `create` on `children` makes children of the Task's work item; `create` on
 * `project` makes top-level items in the Task's project, keyed by an external
 * id so a repeat create returns the existing item. `update` on `project` lets
 * a code step write items the project already has, including closing and
 * reopening them. `create` and `label` name the labels they may set, add or
 * remove; `update` on `project` may name them too.
 *
 * `create` and `update` on `project` may carry a `keyPrefix`: the grant then
 * covers only items whose `platformKey` starts with it, so a step can hold
 * one grant per source. A step's work-item grants never go beyond what the
 * claiming user may do: every use also checks the user's project permission.
 *
 * `create` on `pipelineDraft`, scope `project`, lets the agent save builder
 * drafts (steps, a pipeline, an automation) under its chat's builder session.
 * Drafts never run until someone saves the session. Any step may hold it;
 * every use also needs the claiming user's `pipelines:write`.
 *
 * `read` includes the item's posted comments under the same scope, with no
 * additional permission. It excludes pending drafts, conversations, execution
 * transcripts and attachment downloads. Reading does not allow posting comments;
 * that requires `comment`. Related-item summaries do not include comments: read
 * the related item explicitly with a grant covering it.
 *
 * `write` on `repo`, scope `self`, is the **repo grant** (ADR 0031): the Task
 * may write to the project's repo (`project.gitUrl`). A Task without it
 * reads the repo only. It is not a work-item grant: it never counts as
 * `self` or `children` on a work item, and a Task with no work item keeps it.
 */
export const grantResourceValues = [
  "workItem",
  "pipelineDraft",
  "repo",
] as const;

export const grantActionValues = [
  "read",
  "update",
  "comment",
  "label",
  "block",
  "close",
  "create",
  "write",
] as const;

export const grantScopeValues = ["self", "children", "project"] as const;

const changeScopeValues = ["self", "children"] as const;

export type GrantResource = (typeof grantResourceValues)[number];

export type GrantAction = (typeof grantActionValues)[number];

export type GrantScope = (typeof grantScopeValues)[number];

/** The scopes a grant that changes work items may cover. */
export type ChangeGrantScope = (typeof changeScopeValues)[number];

/** The scopes a `create` grant may cover. */
export type CreateGrantScope = "children" | "project";

const grantLabelsSchema = labelsSchema
  .min(1)
  .refine((labels) => new Set(labels).size === labels.length, {
    message: "Grant labels must be unique",
  });

/** A `platformKey` prefix a `project` grant is limited to. */
export const grantKeyPrefixSchema = z.string().min(1).max(200);

const resource = z.literal("workItem");

const scope = z.enum(changeScopeValues);

const keyPrefix = grantKeyPrefixSchema.optional();

const workItemGrantSchema = z.discriminatedUnion("action", [
  z.object({
    resource,
    action: z.literal("read"),
    scope: z.enum(grantScopeValues),
  }),
  z.discriminatedUnion("scope", [
    z.object({ resource, action: z.literal("update"), scope }),
    z.object({
      resource,
      action: z.literal("update"),
      scope: z.literal("project"),
      keyPrefix,
      labels: grantLabelsSchema.optional(),
    }),
  ]),
  z.object({ resource, action: z.literal("comment"), scope }),
  z.object({
    resource,
    action: z.literal("label"),
    scope,
    labels: grantLabelsSchema,
  }),
  z.object({ resource, action: z.literal("block"), scope }),
  z.object({ resource, action: z.literal("close"), scope }),
  z.discriminatedUnion("scope", [
    z.object({
      resource,
      action: z.literal("create"),
      scope: z.literal("children"),
      labels: grantLabelsSchema,
    }),
    z.object({
      resource,
      action: z.literal("create"),
      scope: z.literal("project"),
      labels: grantLabelsSchema,
      keyPrefix,
    }),
  ]),
]);

const pipelineDraftCreateGrantSchema = z.object({
  resource: z.literal("pipelineDraft"),
  action: z.literal("create"),
  scope: z.literal("project"),
});

export const repoWriteGrantSchema = z.object({
  resource: z.literal("repo"),
  action: z.literal("write"),
  scope: z.literal("self"),
});

/**
 * A **store grant** (ADR 0036): a code step may `read`, or `write` (which
 * implies `read`), one namespace of its project's store. It has no scope:
 * it always covers the Task's project, with or without a work item.
 */
export const storeGrantSchema = z.object({
  resource: z.literal("store"),
  action: z.enum(["read", "write"]),
  namespace: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[a-z0-9._:-]+$/),
});

export const grantSchema = z.discriminatedUnion("resource", [
  workItemGrantSchema,
  pipelineDraftCreateGrantSchema,
  repoWriteGrantSchema,
  storeGrantSchema,
  filesGrantSchema,
]);

export type Grant = z.infer<typeof grantSchema>;

/** A grant on a namespace of the project's store. */
export type StoreResourceGrant = z.infer<typeof storeGrantSchema>;

/** A grant on a folder of the project's Files. */
export type FilesResourceGrant = z.infer<typeof filesGrantSchema>;

/** A grant on work items. */
export type WorkItemGrant = z.infer<typeof workItemGrantSchema>;

/** The `pipelineDraft:create` grant on `project`. */
export type PipelineDraftCreateGrant = z.infer<
  typeof pipelineDraftCreateGrantSchema
>;

/** The repo grant: `write` on `repo`, scope `self`. */
export type RepoWriteGrant = z.infer<typeof repoWriteGrantSchema>;

/** A `create` grant on `project`. */
export type ProjectCreateGrant = Extract<
  WorkItemGrant,
  { action: "create"; scope: "project" }
>;

/** An `update` grant on `project`. */
export type ProjectUpdateGrant = Extract<
  WorkItemGrant,
  { action: "update"; scope: "project" }
>;

/**
 * A grant's `(resource, action, scope, keyPrefix)`; a store grant's
 * `(resource, action, namespace)`; a files grant's `(resource, action, path)`.
 */
export const grantKey = (grant: Grant) =>
  grant.resource === "store"
    ? `store:${grant.action}:${grant.namespace}`
    : grant.resource === "files"
      ? `files:${grant.action}:${grant.path}`
      : `${grant.resource}:${grant.action}:${grant.scope}:${"keyPrefix" in grant ? (grant.keyPrefix ?? "") : ""}`;

/** At most one grant per `(resource, action, scope, keyPrefix)`. */
export const grantsSchema = z
  .array(grantSchema)
  .refine((grants) => new Set(grants.map(grantKey)).size === grants.length, {
    message:
      "Grants must have at most one grant per resource, action, scope and key prefix",
  });

/**
 * Why `grants` don't fit a step of `kind`, one message per grant; empty when
 * they do. Store grants are for `code` steps only; files grants for `code`
 * and agent steps (`agent`, stored as `user_defined` on a step definition).
 * A `code` step may hold only `read`, `create` and `update` on `project`;
 * other steps may not hold `update` on `project`, which only code
 * steps use. No step lists the repo grant: a Task holds it when its step's
 * repo is `readWrite`.
 */
export const grantKindRefusals = (
  kind: string,
  grants: readonly Grant[],
): string[] =>
  grants.flatMap((grant) => {
    if (grant.resource === "repo") {
      return [
        "A step may not list write on repo; a Task holds it when its step's repo mode is readWrite",
      ];
    }
    if (grant.resource === "store") {
      return kind === "code"
        ? []
        : [
            `Only a 'code' step may hold ${grant.action} on store; a '${kind}' step may not`,
          ];
    }
    if (grant.resource === "files") {
      return kind === "code" || kind === "agent" || kind === "user_defined"
        ? []
        : [
            `Only a 'code' or 'agent' step may hold ${grant.action} on files; a '${kind}' step may not`,
          ];
    }
    if (kind === "code") {
      return grant.scope === "project"
        ? []
        : [
            `A 'code' step may only hold read, create and update grants on project, not ${grant.action} on ${grant.scope}`,
          ];
    }
    return grant.action === "update" && grant.scope === "project"
      ? [
          `Only a 'code' step may hold update on project; a '${kind}' step may not`,
        ]
      : [];
  });

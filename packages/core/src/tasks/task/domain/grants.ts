import {
  grantScopeValues,
  type GrantAction,
  type GrantScope,
  type Grant,
  type StoreResourceGrant,
  type FilesResourceGrant,
  type WorkItemGrant,
  type RepoWriteGrant,
  type ProjectCreateGrant,
  type ProjectUpdateGrant,
  grantKey,
  grantKindRefusals,
} from "../contracts/grants";

/** Whether `grant` is on work items. */
export const isWorkItemGrant = (grant: Grant): grant is WorkItemGrant =>
  grant.resource === "workItem";

/** Whether `grants` hold `pipelineDraft:create` on `project`. */
export const holdsPipelineDraftCreate = (grants: readonly Grant[]): boolean =>
  grants.some((grant) => grant.resource === "pipelineDraft");

/** The repo grant. */
export const REPO_WRITE_GRANT: RepoWriteGrant = {
  resource: "repo",
  action: "write",
  scope: "self",
};

/** Whether `grants` hold the repo grant (`write` on `repo`). */
export const holdsRepoWrite = (grants: readonly Grant[]): boolean =>
  grants.some((grant) => grant.resource === "repo");

/** `grants` with the repo grant joined in when `repoWrite`, else as given. */
export const withRepoWrite = (
  grants: readonly Grant[],
  repoWrite: boolean,
): Grant[] =>
  repoWrite ? mergeGrants(grants, [REPO_WRITE_GRANT]) : [...grants];

/** Whether `grant` is on the project's store. */
export const isStoreResourceGrant = (
  grant: Grant,
): grant is StoreResourceGrant => grant.resource === "store";

/**
 * The store grants among `grants`, as `{ action, namespace }`, at most one
 * per namespace: `write` wins over `read`, since it implies it.
 */
export const storeGrantsOf = (
  grants: readonly Grant[],
): { action: "read" | "write"; namespace: string }[] => {
  const byNamespace = new Map<string, "read" | "write">();
  for (const grant of grants) {
    if (!isStoreResourceGrant(grant)) continue;
    if (byNamespace.get(grant.namespace) === "write") continue;
    byNamespace.set(grant.namespace, grant.action);
  }
  return [...byNamespace].map(([namespace, action]) => ({ action, namespace }));
};

/** Whether `grant` is on a folder of the project's Files. */
export const isFilesResourceGrant = (
  grant: Grant,
): grant is FilesResourceGrant => grant.resource === "files";

/** The files grants among `grants`, as `{ action, path, overwrite? }`. */
export const filesGrantsOf = (
  grants: readonly Grant[],
): {
  action: "read" | "write" | "delete";
  path: string;
  overwrite?: boolean;
}[] =>
  grants.filter(isFilesResourceGrant).map((grant) => ({
    action: grant.action,
    path: grant.path,
    ...(grant.action === "write" && grant.overwrite !== undefined
      ? { overwrite: grant.overwrite }
      : {}),
  }));

const overwriteOf = (grant: Grant): boolean =>
  grant.resource === "files" &&
  grant.action === "write" &&
  grant.overwrite === true;

const unionLabels = (
  held: readonly string[] | undefined,
  added: readonly string[] | undefined,
): string[] | undefined =>
  held === undefined || added === undefined
    ? undefined
    : [...new Set([...held, ...added])];

/**
 * `held` with `added` joined in, at most one grant per `(resource, action,
 * scope, keyPrefix)`. When a grant for the same key is already held, their
 * labels are merged; an `update` grant naming no labels covers any, so it
 * stays unlimited. Never removes a grant.
 */
export const mergeGrants = (
  held: readonly Grant[],
  added: readonly Grant[],
): Grant[] => {
  const merged = new Map<string, Grant>(
    held.map((grant) => [grantKey(grant), { ...grant }]),
  );
  for (const grant of added) {
    const key = grantKey(grant);
    const existing = merged.get(key);
    if (existing === undefined) {
      merged.set(key, { ...grant });
    } else if (overwriteOf(grant) && !overwriteOf(existing)) {
      merged.set(key, { ...existing, overwrite: true } as Grant);
    } else if ("labels" in existing && existing.labels !== undefined) {
      const labels = unionLabels(
        existing.labels,
        "labels" in grant ? grant.labels : undefined,
      );
      const next: Grant & { labels?: string[] } = { ...existing };
      if (labels === undefined) {
        delete next.labels;
      } else {
        next.labels = labels;
      }
      merged.set(key, next);
    }
  }
  return [...merged.values()];
};

/**
 * The part of `requested` that `held` doesn't already cover. A grant with no
 * held grant of its key stays as asked. One whose key is held is dropped
 * when the held grant names no labels (it covers any) or names every label
 * asked for. A labelled grant only partly covered stays, narrowed to the
 * labels not held yet; an unlimited `update` asked over a labelled one stays.
 */
export const grantsNotHeld = (
  held: readonly Grant[],
  requested: readonly Grant[],
): Grant[] => {
  const heldByKey = new Map(held.map((grant) => [grantKey(grant), grant]));
  return requested.flatMap((grant): Grant[] => {
    const existing = heldByKey.get(grantKey(grant));
    if (
      existing === undefined ||
      (overwriteOf(grant) && !overwriteOf(existing))
    ) {
      return [{ ...grant }];
    }
    const heldLabels = "labels" in existing ? existing.labels : undefined;
    const asked = "labels" in grant ? grant.labels : undefined;
    if (heldLabels === undefined) {
      return [];
    }
    if (asked === undefined) {
      return [{ ...grant }];
    }
    const added = asked.filter((label) => !heldLabels.includes(label));
    return added.length === 0 ? [] : [{ ...grant, labels: added } as Grant];
  });
};

/**
 * Why an agent may not ask for `grants` at runtime, one message per grant;
 * empty when it may (decision 10 of `docs/plans/github-app-repo-access.md`).
 * Unlike a step's list (`grantKindRefusals`), a request may name the repo
 * grant. A chat may ask for nothing else: its work item grants come from its
 * chat config. Other grants follow `grantKindRefusals` for an `agent` step.
 */
export const requestedGrantRefusals = (
  grants: readonly Grant[],
  subject: { chat: boolean },
): string[] =>
  grants.flatMap((grant) => {
    if (grant.resource === "repo") {
      return [];
    }
    if (subject.chat) {
      return [
        `A chat may only ask for write on repo, not ${grant.action} on ${grant.resource}`,
      ];
    }
    return grantKindRefusals("agent", [grant]);
  });

const readSelf: Grant = { resource: "workItem", action: "read", scope: "self" };

/** The grants in `grants` scoped to the Task's own work item or its children. */
export const workItemScopedGrants = (
  grants: readonly Grant[],
): WorkItemGrant[] =>
  grants.filter(
    (grant): grant is WorkItemGrant =>
      isWorkItemGrant(grant) && grant.scope !== "project",
  );

/**
 * A Task's grants, from its step's grants and what it is about:
 *
 * - On a work item: the step's grants plus `read` on `self`, which every such
 *   Task has.
 * - With no work item (a scheduled Task, a chat): only the `project`, repo,
 *   store and files grants, since there is no work item `self` or
 *   `children`.
 */
export const taskGrants = (
  stepGrants: readonly Grant[],
  subject: { workItemId: string | null },
): Grant[] => {
  if (subject.workItemId === null) {
    return stepGrants
      .filter(
        (grant) =>
          grant.resource === "repo" ||
          grant.resource === "store" ||
          grant.resource === "files" ||
          grant.scope === "project",
      )
      .map((grant) => ({ ...grant }));
  }
  const grants = stepGrants.map((grant) => ({ ...grant }));
  if (findGrant(grants, "read", "self")) {
    return grants;
  }
  return [readSelf, ...grants];
};

/**
 * The `project` grant for `action` that covers `platformKey`: one with no
 * `keyPrefix`, or whose `keyPrefix` the key starts with. The longest matching
 * prefix wins, so labels come from the most specific grant.
 */
const projectGrantFor = <G extends ProjectCreateGrant | ProjectUpdateGrant>(
  grants: readonly Grant[],
  action: G["action"],
  platformKey: string,
): G | undefined => {
  const covering = grants.filter(
    (grant): grant is G =>
      grant.resource === "workItem" &&
      grant.action === action &&
      grant.scope === "project" &&
      platformKey.startsWith((grant as G).keyPrefix ?? ""),
  );
  return covering.reduce<G | undefined>(
    (best, grant) =>
      best === undefined ||
      (grant.keyPrefix ?? "").length > (best.keyPrefix ?? "").length
        ? grant
        : best,
    undefined,
  );
};

/** The `create` grant on `project` that covers `platformKey`, if any. */
export const createGrantFor = (
  grants: readonly Grant[],
  platformKey: string,
): ProjectCreateGrant | undefined =>
  projectGrantFor<ProjectCreateGrant>(grants, "create", platformKey);

/** The `update` grant on `project` that covers `platformKey`, if any. */
export const updateGrantFor = (
  grants: readonly Grant[],
  platformKey: string,
): ProjectUpdateGrant | undefined =>
  projectGrantFor<ProjectUpdateGrant>(grants, "update", platformKey);

/** The work item grant for `action` on `scope`, if any. */
export const findGrant = <A extends GrantAction>(
  grants: readonly Grant[],
  action: A,
  scope: GrantScope,
): Extract<WorkItemGrant, { action: A }> | undefined =>
  grants.find(
    (grant): grant is Extract<WorkItemGrant, { action: A }> =>
      grant.resource === "workItem" &&
      grant.action === action &&
      grant.scope === scope,
  );

/**
 * Why a grant doesn't cover `labels` on `workItemId`, written for the agent;
 * null when every label is in the grant's labels.
 */
export const grantLabelsRefusal = (
  grant: Extract<WorkItemGrant, { labels: string[] }>,
  labels: readonly string[],
  workItemId: string,
): string | null => {
  const outside = labels.filter((label) => !grant.labels.includes(label));
  if (outside.length === 0) {
    return null;
  }
  return `This Task may not ${grant.action} work item ${workItemId} with labels ${outside.join(", ")}: its ${grant.action} grant on ${grant.scope} covers ${grant.labels.join(", ")}`;
};

/** Every scope a work item grant for `action` covers. */
export const scopesFor = (
  grants: readonly Grant[],
  action: GrantAction,
): GrantScope[] =>
  grantScopeValues.filter(
    (scope) => findGrant(grants, action, scope) !== undefined,
  );

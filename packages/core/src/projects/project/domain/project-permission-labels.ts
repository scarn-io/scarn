/**
 * Human-readable labels for `<resource>:<action>` project permissions.
 *
 * Dependency-free so it can be bundled into Next client components through
 * `@scarn/api/frontend-contracts`. Keyed by the canonical vocabulary in
 * `project-permission.ts`; a permission outside it (from an older or newer
 * deploy) falls back to its raw string rather than failing.
 */

export const RESOURCE_LABELS: Readonly<Record<string, string>> = {
  "work-items": "work items",
  executions: "pipeline runs",
  comments: "comments",
  "work-item-platform-comment": "tracker comments",
  secrets: "project secrets",
  "secret-values": "secret values on workers",
  pipelines: "pipelines",
  settings: "project settings",
  integrations: "integrations",
  members: "members and invites",
  code: "repository code",
  store: "project store",
  files: "project files",
};

export const ACTION_LABELS: Readonly<Record<string, string>> = {
  read: "View",
  write: "Edit",
};

/** Permissions whose meaning doesn't read as "<action> <resource>". */
const PERMISSION_LABELS: Readonly<Record<string, string>> = {
  "secret-values:read": "Receive secret values on workers",
};

export function formatProjectPermission(permission: string): string {
  const override = PERMISSION_LABELS[permission];
  if (override !== undefined) {
    return override;
  }
  const [resource, action, ...rest] = permission.split(":");
  if (resource === undefined || action === undefined || rest.length > 0) {
    return permission;
  }
  const resourceLabel = RESOURCE_LABELS[resource];
  const actionLabel = ACTION_LABELS[action];
  if (resourceLabel === undefined || actionLabel === undefined) {
    return permission;
  }
  return `${actionLabel} ${resourceLabel}`;
}

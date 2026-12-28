import { z } from "zod";
import {
  PROJECT_PERMISSIONS,
  type ProjectPermission,
} from "./project-permission";

/**
 * Built-in project roles. A membership (and an invite) stores one of these
 * names; the permissions it grants are resolved from this map at read time.
 *
 * `admin` is granted every permission in the canonical vocabulary, so new
 * permissions reach admins automatically. `read` is an explicit allow-list, and
 * `write` is an explicit allow-list on top of `read`, so a new permission
 * reaches neither until it is added here. A stored role this code doesn't know
 * grants nothing.
 */

export const PROJECT_ROLE_NAMES = ["read", "write", "admin"] as const;

export type ProjectRole = (typeof PROJECT_ROLE_NAMES)[number];

export const projectRoleSchema = z.enum(PROJECT_ROLE_NAMES);

export const isProjectRole = (value: string): value is ProjectRole =>
  (PROJECT_ROLE_NAMES as readonly string[]).includes(value);

const ALL_PROJECT_PERMISSIONS: readonly ProjectPermission[] =
  PROJECT_PERMISSIONS;

const READ_PERMISSIONS: readonly ProjectPermission[] = [
  "code:read",
  "comments:read",
  "executions:read",
  "files:read",
  "integrations:read",
  "members:read",
  "pipelines:read",
  "secrets:read",
  "settings:read",
  "store:read",
  "work-item-platform-comment:read",
  "work-items:read",
];

/**
 * The reads anyone gets on a `visibility: "public"` project, member or not,
 * signed in or anonymous. Nothing else falls back. See
 * `docs/adr/0017-project-permissions-read-write.md`.
 */
export const PUBLIC_PROJECT_PERMISSIONS: readonly ProjectPermission[] = [
  "comments:read",
  "executions:read",
  "work-item-platform-comment:read",
  "work-items:read",
];

const WRITE_PERMISSIONS: readonly ProjectPermission[] = [
  ...READ_PERMISSIONS,
  "code:write",
  "comments:write",
  "executions:write",
  "files:write",
  "secret-values:read",
  "store:write",
  "work-item-platform-comment:write",
  "work-items:write",
].sort();

export type ProjectRoleDefinition = {
  readonly name: ProjectRole;
  readonly label: string;
  readonly description: string;
  readonly permissions: readonly ProjectPermission[];
};

export const PROJECT_ROLES: readonly ProjectRoleDefinition[] = [
  {
    name: "read",
    label: "Read",
    description: "View work items, comments and pipeline runs.",
    permissions: READ_PERMISSIONS,
  },
  {
    name: "write",
    label: "Write",
    description:
      "Edit work items, answer agents, start, rerun or cancel pipeline runs, and get code written to the repo.",
    permissions: WRITE_PERMISSIONS,
  },
  {
    name: "admin",
    label: "Admin",
    description:
      "Everything, including pipelines, settings, integrations, project secrets and who can access the project.",
    permissions: ALL_PROJECT_PERMISSIONS,
  },
];

const ROLE_PERMISSIONS: ReadonlyMap<string, readonly ProjectPermission[]> =
  new Map(PROJECT_ROLES.map((role) => [role.name, role.permissions]));

export const permissionsForRole = (
  role: string,
): readonly ProjectPermission[] => ROLE_PERMISSIONS.get(role) ?? [];

export const rolesGrantingPermission = (
  permission: ProjectPermission,
): ProjectRole[] =>
  PROJECT_ROLES.filter((role) => role.permissions.includes(permission)).map(
    (role) => role.name,
  );

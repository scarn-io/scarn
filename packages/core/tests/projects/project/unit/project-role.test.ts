import { describe, expect } from "bun:test";
import { concurrentTest } from "tests/utils";
import { PROJECT_PERMISSIONS } from "@/projects/project/contracts/project-permission";
import {
  PROJECT_ROLES,
  PUBLIC_PROJECT_PERMISSIONS,
  isProjectRole,
  permissionsForRole,
  projectRoleSchema,
  rolesGrantingPermission,
} from "@/projects/project/contracts/project-role";

const READ_ROLE_PERMISSIONS = [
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

const WRITE_ROLE_PERMISSIONS = [
  "code:read",
  "code:write",
  "comments:read",
  "comments:write",
  "executions:read",
  "executions:write",
  "files:read",
  "files:write",
  "integrations:read",
  "members:read",
  "pipelines:read",
  "secret-values:read",
  "secrets:read",
  "settings:read",
  "store:read",
  "store:write",
  "work-item-platform-comment:read",
  "work-item-platform-comment:write",
  "work-items:read",
  "work-items:write",
];

const ADMIN_ROLE_PERMISSIONS = [
  "code:read",
  "code:write",
  "comments:read",
  "comments:write",
  "executions:read",
  "executions:write",
  "files:read",
  "files:write",
  "integrations:read",
  "integrations:write",
  "members:read",
  "members:write",
  "pipelines:read",
  "pipelines:write",
  "secret-values:read",
  "secret-values:write",
  "secrets:read",
  "secrets:write",
  "settings:read",
  "settings:write",
  "store:read",
  "store:write",
  "work-item-platform-comment:read",
  "work-item-platform-comment:write",
  "work-items:read",
  "work-items:write",
];

describe("project roles", () => {
  concurrentTest("are read, write and admin, in that order", () => {
    expect(PROJECT_ROLES.map((role) => role.name)).toEqual([
      "read",
      "write",
      "admin",
    ]);
  });

  concurrentTest("read grants its explicit list of reads and nothing else", () => {
    expect(permissionsForRole("read")).toEqual(READ_ROLE_PERMISSIONS);
  });

  concurrentTest(
    "a public project lets anyone read work items, comments, tracker comments and pipeline runs",
    () => {
      expect([...PUBLIC_PROJECT_PERMISSIONS].sort()).toEqual([
        "comments:read",
        "executions:read",
        "work-item-platform-comment:read",
        "work-items:read",
      ]);
    },
  );

  concurrentTest(
    "write adds work items, comments, running pipelines, tracker comments, code, store and files",
    () => {
      expect(permissionsForRole("write")).toEqual(WRITE_ROLE_PERMISSIONS);
    },
  );

  concurrentTest("admin has every permission", () => {
    expect(permissionsForRole("admin")).toEqual(ADMIN_ROLE_PERMISSIONS);
    expect(permissionsForRole("admin")).toEqual([...PROJECT_PERMISSIONS]);
  });

  concurrentTest("a role the code doesn't know grants nothing", () => {
    expect(permissionsForRole("contributor")).toEqual([]);
    expect(permissionsForRole("")).toEqual([]);
  });

  concurrentTest("only the three role names are accepted at the edges", () => {
    expect(isProjectRole("write")).toBe(true);
    expect(isProjectRole("reviewer")).toBe(false);
    expect(projectRoleSchema.safeParse("admin").success).toBe(true);
    expect(projectRoleSchema.safeParse("owner").success).toBe(false);
  });

  concurrentTest("lists the roles that grant a permission", () => {
    expect(rolesGrantingPermission("executions:read")).toEqual([
      "read",
      "write",
      "admin",
    ]);
    expect(rolesGrantingPermission("executions:write")).toEqual([
      "write",
      "admin",
    ]);
    expect(rolesGrantingPermission("code:write")).toEqual(["write", "admin"]);
    expect(rolesGrantingPermission("files:read")).toEqual([
      "read",
      "write",
      "admin",
    ]);
    expect(rolesGrantingPermission("files:write")).toEqual(["write", "admin"]);
    expect(rolesGrantingPermission("secrets:write")).toEqual(["admin"]);
    expect(rolesGrantingPermission("pipelines:write")).toEqual(["admin"]);
    expect(rolesGrantingPermission("secret-values:read")).toEqual([
      "write",
      "admin",
    ]);
    expect(rolesGrantingPermission("secret-values:write")).toEqual(["admin"]);
    expect(rolesGrantingPermission("unknown:read")).toEqual([]);
  });
});

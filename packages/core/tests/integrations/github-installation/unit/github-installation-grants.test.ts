import { describe, expect, test } from "bun:test";
import { GitHubInstallationEntity } from "@/integrations/github-installation/domain/github-installation-entity";
import { readStoredGitHubInstallationGrants } from "@/integrations/github-installation/contracts/github-installation-grants-stored";
import {
  GITHUB_EVENT_REQUIRED_PERMISSIONS,
  githubAppOperationAccess,
  missingGitHubEventGrants,
} from "@/integrations/github-installation/contracts/github-installation-grants";
import { githubAppOperationPermissions } from "@scarn/sdk/connectors";
import storedGrants from "../fixtures/grants-v1.json";

describe("GitHub installation grants", () => {
  test("metadata-only updates preserve grants", () => {
    const metadata = {
      accountLogin: "example",
      accountType: "User" as const,
      targetType: "all" as const,
      selectedRepositories: null,
    };
    const grants = { permissions: { issues: "write" }, events: ["issues"] };
    const installation = GitHubInstallationEntity.create({
      installationId: "12345",
      ...metadata,
      grants,
    });
    expect(installation.withMetadata(metadata).grants).toEqual(grants);
    expect(
      installation.withMetadata({ ...metadata, grants: null }).grants,
    ).toBeNull();
  });

  test("unknown grants are reported, not assumed granted", () => {
    expect(missingGitHubEventGrants(null, "workflow_run")).toEqual({
      unknown: true,
      events: ["workflow_run"],
      permissions: ["actions"],
    });
  });

  test("accepts SDK automation event names", () => {
    expect(
      missingGitHubEventGrants(null, "integrations.github.check_suite"),
    ).toEqual({
      unknown: true,
      events: ["check_suite"],
      permissions: ["checks"],
    });
  });

  test("a check_suite subscription does not cover check_run", () => {
    const grants = {
      permissions: { checks: "write" },
      events: ["check_suite"],
    };
    expect(missingGitHubEventGrants(grants, "check_suite").events).toEqual([]);
    expect(missingGitHubEventGrants(grants, "check_run")).toEqual({
      unknown: false,
      events: ["check_run"],
      permissions: [],
    });
  });

  test("each supported event requires its subscription and read-or-better permission", () => {
    for (const event of Object.keys(
      GITHUB_EVENT_REQUIRED_PERMISSIONS,
    ) as (keyof typeof GITHUB_EVENT_REQUIRED_PERMISSIONS)[]) {
      const permissions = Object.fromEntries(
        GITHUB_EVENT_REQUIRED_PERMISSIONS[event].map((key) => [key, "write"]),
      );
      expect(
        missingGitHubEventGrants({ permissions, events: [event] }, event),
      ).toEqual({ unknown: false, permissions: [], events: [] });
      expect(
        missingGitHubEventGrants({ permissions, events: [] }, event).events,
      ).toEqual([event]);
      expect(
        missingGitHubEventGrants({ permissions: {}, events: [event] }, event)
          .permissions,
      ).toEqual([...GITHUB_EVENT_REQUIRED_PERMISSIONS[event]]);
    }
  });
});

describe("GitHub App operation access", () => {
  const allowedOf = (
    access: ReturnType<typeof githubAppOperationAccess>,
    name: string,
  ) => access.operations.find((operation) => operation.name === name)?.allowed;

  test("stored grants with checks: read mark the check-run writes as needing approval", () => {
    const stored = readStoredGitHubInstallationGrants(1, storedGrants);
    if (!stored.success) throw new Error("grants-v1.json must read");
    const access = githubAppOperationAccess(stored.value);

    expect(access.unknown).toBe(false);
    expect(access.operations).toHaveLength(
      Object.keys(githubAppOperationPermissions).length,
    );
    expect(allowedOf(access, "create_check_run")).toBe(false);
    expect(allowedOf(access, "update_check_run")).toBe(false);
    expect(allowedOf(access, "get_check_run")).toBe(true);
    expect(allowedOf(access, "list_check_runs_for_ref")).toBe(true);
    expect(allowedOf(access, "get_pull_request")).toBe(true);
    expect(allowedOf(access, "update_pull_request")).toBe(false);
    expect(allowedOf(access, "create_issue_comment")).toBe(true);
    expect(allowedOf(access, "rerun_failed_jobs")).toBe(false);
    expect(access.missing).toEqual([
      { permission: "checks", level: "write" },
      { permission: "statuses", level: "write" },
      { permission: "contents", level: "read" },
      { permission: "pull_requests", level: "write" },
      { permission: "actions", level: "write" },
    ]);
  });

  test("admin satisfies write and every operation is allowed once all are granted", () => {
    const access = githubAppOperationAccess({
      permissions: {
        checks: "admin",
        statuses: "write",
        contents: "write",
        pull_requests: "write",
        issues: "write",
        actions: "write",
      },
      events: [],
    });
    expect(access.operations.every((operation) => operation.allowed)).toBe(
      true,
    );
    expect(access.missing).toEqual([]);
  });

  test("unknown grants are reported and allow nothing", () => {
    const access = githubAppOperationAccess(null, {
      get_check_run: { checks: "read" },
      create_check_run: { checks: "write" },
    });
    expect(access).toEqual({
      unknown: true,
      operations: [
        {
          name: "get_check_run",
          permission: "checks",
          level: "read",
          allowed: false,
        },
        {
          name: "create_check_run",
          permission: "checks",
          level: "write",
          allowed: false,
        },
      ],
      missing: [{ permission: "checks", level: "write" }],
    });
  });

  test("unrecognised grant levels do not count as granted", () => {
    const access = githubAppOperationAccess(
      { permissions: { checks: "future_level" }, events: [] },
      { get_check_run: { checks: "read" } },
    );
    expect(access.missing).toEqual([{ permission: "checks", level: "read" }]);
  });
});

import { describe, expect, test } from "bun:test";
import { GitHubInstallationEntity } from "@/integrations/github-installation/domain/github-installation-entity";
import {
  GITHUB_EVENT_REQUIRED_PERMISSIONS,
  missingGitHubEventGrants,
} from "@/integrations/github-installation/contracts/github-installation-grants";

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

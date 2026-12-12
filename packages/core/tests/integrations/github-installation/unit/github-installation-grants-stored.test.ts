import { describe, expect, test } from "bun:test";
import { readStoredGitHubInstallationGrants } from "@/integrations/github-installation/contracts/github-installation-grants-stored";
import { readGitHubInstallationRow } from "@/integrations/github-installation/infra/drizzle-github-installation-repo";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import current from "../fixtures/grants-v1.json";
import unknown from "../fixtures/grants-v1-unknown.json";

describe("GitHub installation stored grants", () => {
  for (const fixture of [current, unknown]) {
    test(`reads v1 ${fixture.grantsJson === null ? "unknown legacy" : "reported"} grants`, () => {
      expect(
        readStoredGitHubInstallationGrants(fixture.schemaVersion, fixture),
      ).toEqual({ success: true, value: fixture.grantsJson });
    });
  }

  test("reads the current fixture through the repository row mapper", () => {
    const result = readGitHubInstallationRow({
      ...current,
      id: createUuidV7(),
      installationId: "12345",
      accountLogin: "example",
      accountType: "Organization",
      targetType: "all",
      selectedRepositoriesJson: null,
      installedByUserId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.value.grants).toEqual(current.grantsJson);
  });

  test("preserves future permission levels and events without applying write enums", () => {
    expect(readStoredGitHubInstallationGrants(1, current)).toEqual({
      success: true,
      value: current.grantsJson,
    });
  });

  test("rejects unknown versions and broken documents", () => {
    expect(readStoredGitHubInstallationGrants(99, current).success).toBe(false);
    expect(
      readStoredGitHubInstallationGrants(1, {
        grantsJson: { permissions: {}, events: "issues" },
      }).success,
    ).toBe(false);
  });
});

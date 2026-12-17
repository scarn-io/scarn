import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cleanup, render } from "@testing-library/react";
import { installDom } from "@/tests/support/install-dom";
import {
  ProjectIntegrationCard,
  type ProjectIntegrationView,
} from "./project-integration-card";

const SETTINGS_URL =
  "https://github.com/organizations/acme/settings/installations/123";
const APPROVE = /Contents: read and write/;

const props = {
  isSyncing: false,
  disabled: false,
  importSchedules: [],
  onSync: () => {},
  onRemove: () => {},
};

const githubApp = (
  repoAccess: Extract<
    ProjectIntegrationView,
    { kind: "github_app" }
  >["repoAccess"],
): ProjectIntegrationView => ({
  id: "integration-id",
  projectId: "project-id",
  kind: "github_app",
  installationId: "123",
  externalScope: { repos: [{ id: 1, fullName: "acme/app" }] },
  repoAccess,
  status: "active",
  lastSyncedAt: null,
  lastError: null,
  createdAt: "2026-01-01",
});

describe("ProjectIntegrationCard repo access", () => {
  beforeEach(() => {
    installDom();
  });
  afterEach(cleanup);

  const repoAccessText = (repoAccess: Parameters<typeof githubApp>[0]) => {
    const view = render(
      <ProjectIntegrationCard {...props} integration={githubApp(repoAccess)} />,
    );
    return view.getByRole("region", { name: "Repo access" }).textContent;
  };

  test("names the repos runs can read and says pushes need code:write", () => {
    const text = repoAccessText({
      contents: "write",
      installationSettingsUrl: SETTINGS_URL,
    });
    expect(text).toContain("Runs can read acme/app through this App.");
    expect(text).toContain("repo grant");
    expect(text).toContain("code:write");
  });

  test("says reads wait on approval while Contents isn't granted", () => {
    const text = repoAccessText({
      contents: "none",
      installationSettingsUrl: SETTINGS_URL,
    });
    expect(text).toContain("Runs will read acme/app through this App once");
  });

  test("is shown only on GitHub App integrations", () => {
    const view = render(
      <ProjectIntegrationCard
        {...props}
        integration={{
          id: "integration-id",
          projectId: "project-id",
          kind: "bitbucket",
          externalScope: {
            repos: [{ workspace: "acme", slug: "app", fullName: "acme/app" }],
          },
          status: "active",
          lastSyncedAt: null,
          lastError: null,
          createdAt: "2026-01-01",
        }}
      />,
    );
    expect(view.queryByRole("region", { name: "Repo access" })).toBeNull();
  });
});

describe("ProjectIntegrationCard contents approval", () => {
  beforeEach(() => {
    installDom();
  });
  afterEach(cleanup);

  test("asks the owner to approve Contents and links to the installation's settings", () => {
    const view = render(
      <ProjectIntegrationCard
        {...props}
        integration={githubApp({
          contents: "none",
          installationSettingsUrl: SETTINGS_URL,
        })}
      />,
    );
    expect(view.getByText(APPROVE)).toBeTruthy();
    const link = view.getByRole("link", {
      name: "Review the installation's permissions",
    });
    expect(link.getAttribute("href")).toBe(SETTINGS_URL);
  });

  test("still asks when only read is granted", () => {
    const view = render(
      <ProjectIntegrationCard
        {...props}
        integration={githubApp({
          contents: "read",
          installationSettingsUrl: SETTINGS_URL,
        })}
      />,
    );
    expect(view.getByText(APPROVE)).toBeTruthy();
  });

  test("says nothing once write is granted, or when access is unknown", () => {
    for (const repoAccess of [
      { contents: "write" as const, installationSettingsUrl: SETTINGS_URL },
      null,
    ]) {
      const view = render(
        <ProjectIntegrationCard {...props} integration={githubApp(repoAccess)} />,
      );
      expect(view.queryByText(APPROVE)).toBeNull();
      view.unmount();
    }
  });
});

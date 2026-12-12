import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { cleanup, render, waitFor } from "@testing-library/react";
import { installDom } from "@/tests/support/install-dom";
import type { IntegrationRuleStatus } from "./project-event-api";
import { ProjectRouteProvider } from "@/components/project-route-context";

let calls = 0;
let shouldFail = false;
void mock.module("./project-event-api", () => ({
  loadProjectReadiness: () => {
    calls++;
    if (shouldFail) return Promise.reject(new Error("readiness unavailable"));
    return Promise.resolve({ automations: [], integrations: [] });
  },
}));
const { GitHubReadiness, githubReadinessAction, useProjectReadiness } =
  await import("./github-readiness");
const { ProjectIntegrationCard } =
  await import("../settings/project-integration-card");

const status: IntegrationRuleStatus = {
  event: "integrations.github.workflow_run",
  kind: "github_app",
  ready: false,
  warnings: [],
  missingIntegration: false,
  unknown: false,
  missingEvents: [],
  missingPermissions: ["actions"],
  installationSettingsUrls: ["https://github.com/settings/installations/123"],
};

function Probe() {
  const readiness = useProjectReadiness("project-id");
  return <span>{readiness.data ? "Loaded" : "Not loaded"}</span>;
}

describe("GitHub readiness", () => {
  beforeEach(() => {
    installDom();
    calls = 0;
    shouldFail = false;
  });
  afterEach(cleanup);

  test("ready rules render no warning or settings link", () => {
    const view = render(
      <GitHubReadiness
        projectId="project-id"
        statuses={[{ ...status, ready: true }]}
      />,
    );
    expect(view.container.textContent).toBe("");
    expect(view.queryByRole("link")).toBeNull();
  });

  test("missing integration connects the App, not a token", () => {
    const view = render(
      <GitHubReadiness
        projectId="project-id"
        statuses={[{ ...status, missingIntegration: true }]}
      />,
    );
    expect(
      view.getByRole("link", { name: "Connect GitHub" }).getAttribute("href"),
    ).toContain("projectId=project-id");
    expect(view.getByText(/A token connection does not/)).toBeTruthy();
  });

  test("uses structured permissions and installation settings URL", () => {
    const view = render(
      <GitHubReadiness projectId="project-id" statuses={[status]} />,
    );
    expect(
      view
        .getByRole("link", { name: "Approve Actions:read on GitHub" })
        .getAttribute("href"),
    ).toBe(status.installationSettingsUrls[0] ?? "");
    expect(
      githubReadinessAction({
        ...status,
        missingPermissions: ["checks", "pull_requests"],
      }),
    ).toBe("Approve Checks:read, Pull requests:read on GitHub");
  });

  test("unknown grants remain actionable without claiming a permission", () => {
    const view = render(
      <GitHubReadiness
        projectId="project-id"
        statuses={[{ ...status, unknown: true, missingPermissions: [] }]}
      />,
    );
    expect(
      view.getByRole("link", { name: "Refresh or approve access on GitHub" }),
    ).toBeTruthy();
    expect(view.queryByText(/Actions:read/)).toBeNull();
  });

  test("missing event only never asks for Actions permissions", () => {
    const view = render(
      <GitHubReadiness
        projectId="project-id"
        statuses={[
          {
            ...status,
            missingPermissions: [],
            missingEvents: ["workflow_run"],
          },
        ]}
      />,
    );
    expect(
      view.getByRole("link", { name: "Review event access on GitHub" }),
    ).toBeTruthy();
    expect(view.getByText(/Missing event access: workflow_run/)).toBeTruthy();
    expect(view.queryByText(/Actions:read/)).toBeNull();
  });

  test("public nonmembers and members without permission never request readiness", async () => {
    for (const viewer of [
      { isMember: false, permissions: ["executions:read"] },
      { isMember: true, permissions: [] },
    ]) {
      const view = render(
        <ProjectRouteProvider
          username="owner"
          projectSlug="repo"
          projectId="project-id"
          {...viewer}
        >
          <Probe />
        </ProjectRouteProvider>,
      );
      await Promise.resolve();
      expect(calls).toBe(0);
      expect(view.getByText("Not loaded")).toBeTruthy();
      view.unmount();
    }
  });

  test("members with executions:read request readiness", async () => {
    const view = render(
      <ProjectRouteProvider
        username="owner"
        projectSlug="repo"
        projectId="project-id"
        isMember
        permissions={["executions:read"]}
      >
        <Probe />
      </ProjectRouteProvider>,
    );
    await waitFor(() => {
      expect(view.getByText("Loaded")).toBeTruthy();
    });
    expect(calls).toBe(1);
  });

  test("readiness errors are not presented as ready", async () => {
    shouldFail = true;
    function ErrorProbe() {
      const readiness = useProjectReadiness("project-id");
      return (
        <span>
          {readiness.error
            ? "Could not check"
            : readiness.data
              ? "Ready"
              : "Checking"}
        </span>
      );
    }
    const view = render(
      <ProjectRouteProvider
        username="owner"
        projectSlug="repo"
        projectId="project-id"
        isMember
        permissions={["executions:read"]}
      >
        <ErrorProbe />
      </ProjectRouteProvider>,
    );
    expect(view.getByText("Checking")).toBeTruthy();
    await waitFor(() => {
      expect(view.getByText("Could not check")).toBeTruthy();
    });
    expect(view.queryByText("Ready")).toBeNull();
  });

  test("GitHub App card shows waiting automation, token card does not", () => {
    const props = {
      isSyncing: false,
      disabled: false,
      importSchedules: [],
      onSync: () => {},
      onRemove: () => {},
      waitingAutomations: [
        {
          id: "automation-id",
          key: "ci",
          title: "CI follow-up",
          enabled: true,
          statuses: [status],
        },
      ],
    };
    const integration = {
      id: "integration-id",
      projectId: "project-id",
      kind: "github_app" as const,
      installationId: "123",
      externalScope: { repos: [] },
      status: "active" as const,
      lastSyncedAt: null,
      lastError: null,
      createdAt: "2026-01-01",
    };
    const view = render(
      <ProjectIntegrationCard {...props} integration={integration} />,
    );
    expect(view.getByText("CI follow-up · ci")).toBeTruthy();
    view.rerender(
      <ProjectRouteProvider
        username="owner"
        projectSlug="repo"
        projectId="project-id"
        isMember
      >
        <ProjectIntegrationCard
          {...props}
          integration={{ ...integration, kind: "github_token" }}
        />
      </ProjectRouteProvider>,
    );
    expect(view.queryByText("CI follow-up · ci")).toBeNull();
  });
});

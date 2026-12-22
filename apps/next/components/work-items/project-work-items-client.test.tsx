import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { cleanup, render, waitFor } from "@testing-library/react";
import { ProjectRouteProvider } from "@/components/project-route-context";
import { installDom } from "@/tests/support/install-dom";

void mock.module("next/navigation", () => ({
  usePathname: () => "/owner/repo/work-items",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => {} }),
}));

const workItems = await import(
  "@/app/(protected)/projects/_lib/project-work-items"
);
void mock.module("@/app/(protected)/projects/_lib/project-work-items", () => ({
  ...workItems,
  fetchProjectWorkItems: () =>
    Promise.resolve({
      items: [],
      pagination: { page: 1, pageSize: 30, total: 0 },
    }),
}));
void mock.module("@/components/work-items/project-work-items-shell", () => ({
  loadProjectWorkItemsShell: () =>
    Promise.resolve({
      shell: {
        projectName: "Demo",
        hasEnabledProjectAutomation: true,
        scoreCatalog: [],
        labelOptions: [],
      },
      fieldOptions: [],
    }),
}));
void mock.module("@/components/work-items/use-project-members", () => ({
  useProjectMembers: () => ({ members: [], loading: false, error: null }),
}));

const { ProjectWorkItemsClient } = await import("./project-work-items-client");

beforeEach(() => {
  installDom();
});
afterEach(cleanup);

test("the new-project empty state links to project Connections", async () => {
  const view = render(
    <ProjectRouteProvider
      username="owner"
      projectSlug="repo"
      projectId="project-id"
      isMember
    >
      <ProjectWorkItemsClient projectId="project-id" />
    </ProjectRouteProvider>,
  );

  await waitFor(() => {
    expect(
      view.getByRole("link", { name: "project settings" }).getAttribute("href"),
    ).toBe("/owner/repo/settings/connections");
  });
});

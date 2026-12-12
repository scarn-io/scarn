/**
 * Owner badges, secondary states and the Owner filter (setups-and-library
 * decision 29) on the automation rows and pipeline cards.
 */
import { afterEach, describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import {
  parseUuidV7,
  type AutomationListItemContract,
} from "@scarn/api/frontend-contracts";
import { installDom } from "@/tests/support/install-dom";
import type { OwnerFilter } from "./owner-filter";

const dom = installDom({
  url: "https://app.scarn.io/",
  pretendToBeVisual: true,
});
Object.assign(globalThis, {
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
});

const { PROJECT_ID, shipIt, triage, wayfinder } =
  await import("./pipeline-page-tabs-fixtures");

const upgradableLibrary = {
  id: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa701"),
  key: "bug-repro",
  kind: "library" as const,
  state: "active" as const,
  upgradeAvailable: true,
};
const graduatingCustom = {
  id: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa702"),
  key: "triage-flow",
  kind: "custom" as const,
  state: "graduating" as const,
  upgradeAvailable: false,
};

const automations: AutomationListItemContract[] = [
  { ...triage, setup: graduatingCustom },
  { ...wayfinder, setup: null },
];
const definitions = [
  { ...shipIt, setup: upgradableLibrary },
  {
    ...shipIt,
    id: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa102"),
    key: "from-git",
    name: "From git",
    setup: null,
  },
];

void mock.module("@/app/(protected)/projects/_lib/project-work-items", () => ({
  fetchProjectAutomations: () => Promise.resolve(automations),
}));

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({ api: {} }),
}));

void mock.module("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/alice/demo/pipelines",
  useSearchParams: () => new URLSearchParams(),
}));

void mock.module("@/components/pipeline-graph/pipeline-graph-view", () => ({
  PipelineGraphView: () => <div />,
}));

const { cleanup, fireEvent, render, within } =
  await import("@testing-library/react");
const { ProjectRouteProvider } =
  await import("@/components/project-route-context");
const { PipelinesAutomationsSection } =
  await import("./pipelines-automations-section");
const { PipelineCards } = await import("./pipeline-cards");
const { OwnerFilterMenu } = await import("./setup-owner");

const withRoute = (children: ReactNode) => (
  <ProjectRouteProvider
    username="alice"
    projectSlug="demo"
    projectId={PROJECT_ID}
    isMember
    permissions={["pipelines:write"]}
  >
    {children}
  </ProjectRouteProvider>
);

const renderLists = (owner: OwnerFilter | null) =>
  render(
    withRoute(
      <>
        <PipelinesAutomationsSection
          projectId={PROJECT_ID}
          pipelineNames={new Map()}
          inProgress={new Map()}
          owner={owner}
        />
        <PipelineCards
          state={{ status: "loaded", definitions }}
          counts={new Map()}
          projectRef="alice/demo"
          canManage={false}
          showArchived={false}
          onShowArchivedChange={() => {}}
          selectedPipelineDefinitionId={null}
          onChanged={() => {}}
          owner={owner}
        />
      </>,
    ),
  );

describe("setup owners on the Pipelines & Automations page", () => {
  afterEach(() => {
    cleanup();
  });

  test("badges show the owner and state; a setup's badge links to its setup page", async () => {
    const view = renderLists(null);
    await view.findByText("Triage new issues");

    const shipItCard = within(view.getByRole("article", { name: "Ship it" }));
    expect(
      shipItCard.getByRole("link", { name: "From library" }).getAttribute("href"),
    ).toBe("/alice/demo/pipelines/setups/bug-repro");
    expect(shipItCard.getByText("Upgrade available")).toBeTruthy();
    expect(shipItCard.queryByText("Graduating")).toBeNull();
    const gitCard = within(view.getByRole("article", { name: "From git" }));
    expect(gitCard.getByText("In git")).toBeTruthy();
    expect(gitCard.queryByRole("link", { name: "In git" })).toBeNull();

    const rows = within(view.getByRole("region", { name: "Automations" }));
    expect(
      rows.getByRole("link", { name: "Custom" }).getAttribute("href"),
    ).toBe("/alice/demo/pipelines/setups/triage-flow");
    expect(rows.getByText("Graduating")).toBeTruthy();
    expect(rows.getByText("In git")).toBeTruthy();
  });

  test("the Owner filter narrows both the automations and the pipelines", async () => {
    const view = renderLists("git");
    await view.findByText("Wayfinder");

    expect(view.queryByText("Triage new issues")).toBeNull();
    expect(view.getByRole("article", { name: "From git" })).toBeTruthy();
    expect(view.queryByRole("article", { name: "Ship it" })).toBeNull();
  });

  test("a filter that matches nothing says so", async () => {
    const view = renderLists("custom");
    await view.findByText("Triage new issues");

    expect(view.queryByText("Wayfinder")).toBeNull();
    expect(view.getByText("No pipelines match the Owner filter.")).toBeTruthy();
  });

  test("the Owner menu shows the active value and links each choice", () => {
    const view = render(
      <OwnerFilterMenu
        active="git"
        ownerHref={(owner) =>
          owner === null ? "/pipelines" : `/pipelines?owner=${owner}`
        }
      />,
    );

    fireEvent.click(view.getByRole("button", { name: "Owner: In git" }));
    const menu = within(view.getByRole("menu", { name: "Owner" }));
    expect(
      menu.getByRole("menuitem", { name: "From library" }).getAttribute("href"),
    ).toBe("/pipelines?owner=library");
    expect(
      menu.getByRole("menuitem", { name: "Any owner" }).getAttribute("href"),
    ).toBe("/pipelines");
  });
});

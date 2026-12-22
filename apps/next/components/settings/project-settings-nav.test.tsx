import { afterEach, describe, expect, mock, test } from "bun:test";
import { installDom } from "@/tests/support/install-dom";

installDom();

let pathname = "/owner/repo/settings";
void mock.module("next/navigation", () => ({
  usePathname: () => pathname,
}));

const { cleanup, render } = await import("@testing-library/react");
const { SidebarPaneContext } = await import("@/components/sidebar-nav");
const { ProjectSettingsNav } = await import("./project-settings-nav");

function page(canReadExecutions = true) {
  return (
    <ProjectSettingsNav
      settingsHref="/owner/repo/settings"
      canReadExecutions={canReadExecutions}
    >
      <div>Section content</div>
    </ProjectSettingsNav>
  );
}

describe("ProjectSettingsNav", () => {
  afterEach(cleanup);

  test("links desktop rows and mobile tabs to the same section URLs", () => {
    pathname = "/owner/repo/settings";
    const view = render(page());
    const links = [...view.container.querySelectorAll("nav a")];
    const tabs = [...view.container.querySelectorAll('[role="tab"]')];
    const destinations = [
      ["General", "/owner/repo/settings"],
      ["Members", "/owner/repo/settings/members"],
      ["Connections", "/owner/repo/settings/connections"],
      ["Secrets", "/owner/repo/settings/secrets"],
      ["Files", "/owner/repo/settings/files"],
      ["Storage", "/owner/repo/settings/storage"],
      ["Store", "/owner/repo/settings/store"],
      ["Deliveries", "/owner/repo/settings/deliveries"],
    ];
    const destinationsOf = (elements: Element[]) =>
      elements.map((element) => [
        element.textContent,
        element.getAttribute("href"),
      ]);
    expect(destinationsOf(links)).toEqual(destinations);
    expect(destinationsOf(tabs)).toEqual(destinations);
    expect(view.getByText("Section content")).toBeTruthy();
  });

  test.each([
    ["", "General"],
    ["/members", "Members"],
    ["/connections", "Connections"],
    ["/connections/notion", "Connections"],
    ["/secrets", "Secrets"],
    ["/files", "Files"],
    ["/storage", "Storage"],
    ["/store", "Store"],
    ["/deliveries", "Deliveries"],
  ])("selects only %s in both navigation variants", (path, label) => {
    pathname = `/owner/repo/settings${path}`;
    const view = render(page());
    const currentLinks = view.container.querySelectorAll(
      'nav a[aria-current="page"]',
    );
    const selectedTabs = view.container.querySelectorAll(
      '[role="tab"][aria-selected="true"]',
    );
    expect([...currentLinks].map((link) => link.textContent)).toEqual([label]);
    expect([...selectedTabs].map((tab) => tab.textContent)).toEqual([label]);
  });

  test("hides Deliveries in both variants without executions permission", () => {
    pathname = "/owner/repo/settings";
    const view = render(page(false));
    expect(
      view.container.querySelectorAll('a[href$="/deliveries"]').length,
    ).toBe(0);
    expect(view.container.querySelectorAll("nav a").length).toBe(7);
    expect(view.container.querySelectorAll('[role="tab"]').length).toBe(7);
  });

  test("registers compact sidebar while mounted and unregisters on unmount", () => {
    const unregister = mock(() => {});
    const register = mock(() => unregister);
    const view = render(
      <SidebarPaneContext.Provider value={register}>
        {page()}
      </SidebarPaneContext.Provider>,
    );
    expect(register).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(unregister).toHaveBeenCalledTimes(1);
  });
});

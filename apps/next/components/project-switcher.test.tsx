import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  cleanup,
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react";
import { installDom } from "@/tests/support/install-dom";

void mock.module("next/image", () => ({
  default: ({ alt }: { alt?: string }) => (
    <span data-alt={alt} data-testid="mock-next-image" />
  ),
}));

void mock.module("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push() {}, replace() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const project = (
  id: string,
  name: string,
  slug: string,
  ownerUsername: string | null,
) => ({ id, name, slug, ownerUsername, memberships: [] });

let mockProjectsResult: { data: unknown; error: unknown } = {
  data: [],
  error: null,
};
const projectsGetMock = mock(() => Promise.resolve(mockProjectsResult));

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: { projects: { get: projectsGetMock } },
  }),
}));

const { ProjectSwitcher } = await import("./project-switcher");

const DUNDER = { name: "Dunder", ownerUsername: "pam-beesly", slug: "dunder" };

describe("ProjectSwitcher", () => {
  beforeEach(() => {
    const dom = installDom({ url: "https://app.scarn.io/" });
    Object.assign(globalThis, { location: dom.window.location });
    projectsGetMock.mockClear();
    mockProjectsResult = {
      data: [
        project("p1", "Dunder", "dunder", "pam-beesly"),
        project("p2", "Paper", "paper", "michael"),
        project("p3", "Sketches", "sketches", null),
      ],
      error: null,
    };
  });

  afterEach(() => {
    cleanup();
  });

  test("loads projects only when the menu opens, grouped by owner with links", async () => {
    const view = render(
      <ProjectSwitcher
        rail={false}
        anonymous={false}
        viewerUsername="pam-beesly"
        currentProject={DUNDER}
      />,
    );

    expect(view.getByText("Dunder")).toBeTruthy();
    expect(projectsGetMock).not.toHaveBeenCalled();

    fireEvent.click(view.getByRole("button", { name: "Switch project" }));
    expect(projectsGetMock).toHaveBeenCalledTimes(1);

    const menu = await within(document.body).findByRole("menu");
    const paper = await within(menu).findByRole("menuitem", { name: "Paper" });
    expect(paper.getAttribute("href")).toBe("/michael/paper");

    const current = within(menu).getByRole("menuitem", {
      name: /Dunder/,
    });
    expect(current.getAttribute("href")).toBe("/pam-beesly/dunder");
    expect(current.className).toContain("Mui-selected");
    expect(within(current).getByLabelText("Current project")).toBeTruthy();

    // A project without a resolved owner falls under the viewer.
    expect(
      within(menu)
        .getByRole("menuitem", { name: "Sketches" })
        .getAttribute("href"),
    ).toBe("/pam-beesly/sketches");

    const subheaders = within(menu)
      .getAllByRole("listitem")
      .map((el) => el.textContent);
    expect(subheaders).toEqual(["pam-beesly", "michael"]);

    expect(
      within(menu)
        .getByRole("menuitem", { name: "All projects" })
        .getAttribute("href"),
    ).toBe("/");
    expect(
      within(menu)
        .getByRole("menuitem", { name: "New project" })
        .getAttribute("href"),
    ).toBe("/projects/new");
  });

  test("shows scarn outside a project and an error when loading fails", async () => {
    mockProjectsResult = { data: null, error: { status: 500 } };

    const view = render(
      <ProjectSwitcher rail={false} anonymous={false} viewerUsername="pam" />,
    );

    expect(view.getByText("scarn")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Switch project" }));

    await waitFor(() => {
      expect(
        within(document.body).getByText("Couldn’t load projects"),
      ).toBeTruthy();
    });
  });

  test("shows the project name with no menu for an anonymous viewer", () => {
    const view = render(
      <ProjectSwitcher rail={false} anonymous currentProject={DUNDER} />,
    );

    expect(view.getByText("Dunder")).toBeTruthy();
    expect(view.queryByRole("button", { name: "Switch project" })).toBeNull();
    expect(
      view.getByRole("link", { name: "Dunder" }).getAttribute("href"),
    ).toBe("/pam-beesly/dunder");
    expect(projectsGetMock).not.toHaveBeenCalled();
  });
});

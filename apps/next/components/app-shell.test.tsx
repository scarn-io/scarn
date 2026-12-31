import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  cleanup,
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react";
import type { JSDOM } from "jsdom";
import { installPosthogTestMock } from "@scarn/observability/analytics/test-mocks/posthog-browser";
import { installDom } from "@/tests/support/install-dom";

const posthogTestMock = installPosthogTestMock();

let mockSession: {
  user: {
    id: string;
    email: string;
    username: string;
    name: string;
    image: string | null;
  };
} | null = null;

let mockPathname = "/";

const signOutMock = mock(async () => {});
const identifyMock = mock(() => {});
const resetMock = mock(() => {});

void mock.module("next/image", () => ({
  default: ({ alt, src }: { alt?: string; src?: string | { src: string } }) => (
    <span
      data-alt={alt}
      data-src={typeof src === "string" ? src : src?.src}
      data-testid="mock-next-image"
    />
  ),
}));

void mock.module("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push() {}, replace() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

void mock.module("@/app/_lib/auth-client", () => ({
  authClient: {
    useSession: () => ({ data: mockSession }),
    signOut: signOutMock,
  },
}));

void mock.module("@scarn/observability/analytics/browser", () => ({
  init: ({
    key,
    host,
    uiHost,
  }: {
    key: string;
    host: string;
    uiHost?: string;
  }) => {
    posthogTestMock.init(key, {
      api_host: host,
      ui_host: uiHost,
      capture_pageview: false,
      capture_exceptions: true,
      persistence: "localStorage+cookie",
    });
    return true;
  },
  pageView: (url: string) => {
    posthogTestMock.capture("$pageview", { $current_url: url });
  },
  identify: identifyMock,
  reset: resetMock,
}));

const { AppShell, SIDEBAR_COLLAPSED_STORAGE_KEY } = await import("./app-shell");
const { ProjectsSidebarNav } = await import("./sidebar-nav");
const { getUserInitials } = await import("./user-initials");

describe("AppShell", () => {
  let dom: JSDOM;

  beforeEach(() => {
    dom = installDom({ url: "https://app.scarn.io/" });

    const browserImage = dom.window[
      "Image"
    ] as unknown as (typeof globalThis)["Image"];

    Object.assign(globalThis, {
      Image: browserImage,
      location: dom.window.location,
    });

    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (query: string): MediaQueryList =>
        ({
          addEventListener() {},
          addListener() {},
          dispatchEvent() {
            return false;
          },
          matches: false,
          media: query,
          onchange: null,
          removeEventListener() {},
          removeListener() {},
        }) as MediaQueryList,
      writable: true,
    });

    mockPathname = "/";
    identifyMock.mockClear();
    resetMock.mockClear();
    signOutMock.mockClear();
    mockSession = {
      user: {
        id: "user-1",
        email: "pam.beesly@example.com",
        username: "pam-beesly",
        name: "Pam Beesly",
        image: null,
      },
    };
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  test("falls back to user initials and opens the sign-out menu from the profile button", async () => {
    const view = render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    expect(view.getByText("PB")).toBeTruthy();
    expect(view.queryByRole("menuitem", { name: "Sign out" })).toBeNull();

    fireEvent.click(view.getByRole("button", { name: "Open profile menu" }));

    const signOutMenuItem = await within(document.body).findByRole("menuitem", {
      name: "Sign out",
    });
    expect(signOutMenuItem).toBeTruthy();
    expect(within(document.body).getByText("Pam Beesly")).toBeTruthy();
    expect(
      within(document.body).getByText("pam.beesly@example.com"),
    ).toBeTruthy();
  });

  test("links to the viewer's organization usage from the profile menu", async () => {
    const view = render(
      <AppShell personalOrgId="org-1">
        <div>content</div>
      </AppShell>,
    );

    fireEvent.click(view.getByRole("button", { name: "Open profile menu" }));

    const usageLink = await within(document.body).findByRole("menuitem", {
      name: "Organization usage",
    });
    expect(usageLink.getAttribute("href")).toBe(
      "/organizations/org-1/settings",
    );
  });

  test("hides the organization usage link when the viewer has no organization", async () => {
    const view = render(
      <AppShell personalOrgId={null}>
        <div>content</div>
      </AppShell>,
    );

    fireEvent.click(view.getByRole("button", { name: "Open profile menu" }));

    const menu = within(document.body);
    expect(
      await menu.findByRole("menuitem", { name: "Account settings" }),
    ).toBeTruthy();
    expect(
      menu.queryByRole("menuitem", { name: "Organization usage" }),
    ).toBeNull();
  });

  test("renders the user's real profile image when available", () => {
    mockSession = {
      user: {
        id: "user-1",
        email: "pam.beesly@example.com",
        username: "pam-beesly",
        name: "Pam Beesly",
        image: "https://cdn.example.com/pam.png",
      },
    };

    const view = render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );

    const avatarImage = view.getByAltText("Pam Beesly");
    expect(avatarImage.getAttribute("src")).toContain("pam.png");
  });

  test("uses the initial server user while the client session is loading", () => {
    mockSession = null;

    const view = render(
      <AppShell
        initialUser={{
          id: "018f1d9f-4b88-7f2b-9a7a-123456789abc",
          email: "owner-e2e2@example.com",
          username: "owner-e2e2",
          name: "Owner E2E2",
          image: null,
        }}
      >
        <div>content</div>
      </AppShell>,
    );

    expect(view.getByText("OE")).toBeTruthy();
    expect(view.queryByText("?")).toBeNull();
  });

  test("shows a Log in link instead of the profile menu for an anonymous viewer", () => {
    mockSession = null;

    const view = render(
      <AppShell initialUser={null}>
        <div>content</div>
      </AppShell>,
    );

    expect(view.getByRole("link", { name: "Log in" })).toBeTruthy();
    expect(
      view.queryByRole("button", { name: "Open profile menu" }),
    ).toBeNull();
  });

  test("collapses the sidebar to a rail and remembers the choice", () => {
    const view = render(
      <AppShell sidebarContent={<ProjectsSidebarNav />}>
        <div>content</div>
      </AppShell>,
    );

    const nav = view.getByRole("navigation", { name: "Main" });
    expect(within(nav).getByText("Projects")).toBeTruthy();

    fireEvent.click(view.getByRole("button", { name: "Collapse sidebar" }));

    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe(
      "1",
    );
    expect(within(nav).queryByText("Projects")).toBeNull();
    expect(within(nav).getByRole("link", { name: "Projects" })).toBeTruthy();

    fireEvent.click(view.getByRole("button", { name: "Expand sidebar" }));

    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe(
      "0",
    );
    expect(within(nav).getByText("Projects")).toBeTruthy();
  });

  test("starts collapsed when the stored choice says so", () => {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, "1");

    const view = render(
      <AppShell sidebarContent={<ProjectsSidebarNav />}>
        <div>content</div>
      </AppShell>,
    );

    expect(view.getByRole("button", { name: "Expand sidebar" })).toBeTruthy();
    expect(
      within(view.getByRole("navigation", { name: "Main" })).queryByText(
        "Projects",
      ),
    ).toBeNull();
  });

  test("shows the rail while a page has its own side pane, without storing it", async () => {
    mockPathname = "/pam-beesly/dunder/runs/1";
    const { useCompactSidebar } = await import("./sidebar-nav");
    const PagePane = () => {
      useCompactSidebar();
      return <div>pane</div>;
    };
    const shell = (pane: boolean) => (
      <AppShell sidebarContent={<ProjectsSidebarNav />}>
        {pane ? <PagePane /> : <div>content</div>}
      </AppShell>
    );

    const view = render(shell(true));
    const nav = view.getByRole("navigation", { name: "Main" });
    expect(within(nav).queryByText("Projects")).toBeNull();

    fireEvent.click(view.getByRole("button", { name: "Expand sidebar" }));
    expect(within(nav).getByText("Projects")).toBeTruthy();
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe(
      "0",
    );

    mockPathname = "/pam-beesly/dunder/runs/2";
    view.rerender(shell(true));
    expect(within(nav).queryByText("Projects")).toBeNull();

    view.rerender(shell(false));
    expect(within(nav).getByText("Projects")).toBeTruthy();
  });

  test("opens the mobile drawer from the top bar and closes it on navigation", async () => {
    mockPathname = "/pam-beesly/dunder";

    const view = render(
      <AppShell title="Dunder Mifflin" sidebarContent={<ProjectsSidebarNav />}>
        <div>content</div>
      </AppShell>,
    );

    expect(view.getByText("Dunder Mifflin")).toBeTruthy();
    // The open drawer is a modal that marks the rest of the page aria-hidden,
    // so count sidebars including hidden ones.
    expect(
      view.getAllByRole("navigation", { name: "Main", hidden: true }),
    ).toHaveLength(1);

    fireEvent.click(view.getByRole("button", { name: "Open navigation" }));

    expect(
      within(document.body).getAllByRole("navigation", {
        name: "Main",
        hidden: true,
      }),
    ).toHaveLength(2);

    mockPathname = "/pam-beesly/dunder/runs";
    view.rerender(
      <AppShell title="Dunder Mifflin" sidebarContent={<ProjectsSidebarNav />}>
        <div>content</div>
      </AppShell>,
    );

    await waitFor(() => {
      expect(
        within(document.body).getAllByRole("navigation", {
          name: "Main",
          hidden: true,
        }),
      ).toHaveLength(1);
    });
  });
});

describe("getUserInitials", () => {
  test("derives initials from the username first, then the name, never the email", () => {
    // Username wins, with hyphens/underscores treated as word separators.
    expect(getUserInitials("pam-beesly", "Pam Beesly")).toBe("PB");
    expect(getUserInitials("quiet_fox", null)).toBe("QF");
    expect(getUserInitials("solo", null)).toBe("SO");
    // Falls back to the display name when there is no username.
    expect(getUserInitials(null, "Pam Beesly")).toBe("PB");
    // No email fallback: nothing usable resolves to "?".
    expect(getUserInitials(null, null)).toBe("?");
    expect(getUserInitials("", "")).toBe("?");
  });
});

import { afterEach, describe, expect, mock, test } from "bun:test";
import { installDom } from "@/tests/support/install-dom";

installDom();

let pathname = "/account/secrets";
void mock.module("next/navigation", () => ({
  usePathname: () => pathname,
}));

const { cleanup, render } = await import("@testing-library/react");
const { AccountTabs } = await import("./account-tabs");

describe("AccountTabs", () => {
  afterEach(() => {
    cleanup();
  });

  test("links each tab to its URL and selects the current one", () => {
    pathname = "/account/secrets";
    const view = render(<AccountTabs />);

    const profile = view.getByRole("tab", { name: "Profile" });
    const secrets = view.getByRole("tab", { name: "Secrets" });
    expect(profile.getAttribute("href")).toBe("/account/settings");
    expect(secrets.getAttribute("href")).toBe("/account/secrets");
    expect(secrets.getAttribute("aria-selected")).toBe("true");
    expect(profile.getAttribute("aria-selected")).toBe("false");
  });

  test("selects Profile on the settings page", () => {
    pathname = "/account/settings";
    const view = render(<AccountTabs />);

    expect(
      view.getByRole("tab", { name: "Profile" }).getAttribute("aria-selected"),
    ).toBe("true");
  });
});

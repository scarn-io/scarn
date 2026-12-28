import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import {
  cleanup,
  fireEvent,
  PROJECT_ID,
  render,
  resetHarness,
  waitFor,
} from "../project-mcp-connections-panel-test-support";
import type { ConnectContext } from "./connection-dialog";

const api = await import("@/app/_lib/scarn-browser-api-client");
const { OAuthConnectStep } = await import("./oauth-connect-step");
const get = mock(() =>
  Promise.resolve({
    data: [] as Record<string, string>[],
    error: null,
  }),
);
let restoreClient = () => {};
let opened: string[];
const context = (id: string): ConnectContext => ({
  row: {
    key: id,
    label: id === "slack" ? "Slack" : "GitHub",
    accounts: [],
    capabilities: [],
    source: "catalog",
    flags: [],
  },
  method: { id, type: "popup", install: true },
  capability: {
    key: "webhooks",
    methods: [],
    purpose: "",
    state: "off",
    summary: "",
    signsInWith: "",
    details: [],
    action: null,
    targets: [],
  },
  onBack: () => {},
  onClose: () => {},
  onConnected: () => {},
});

beforeEach(() => {
  resetHarness();
  opened = [];
  get.mockClear();
  get.mockImplementation(() => Promise.resolve({ data: [], error: null }));
  const clientSpy = spyOn(api, "getBrowserScarnApiClient").mockImplementation(
    () =>
      ({
        api: { projects: () => ({ integrations: { get } }) },
      }) as unknown as ReturnType<typeof api.getBrowserScarnApiClient>,
  );
  restoreClient = () => {
    clientSpy.mockRestore();
  };
  window.open = mock((url, target, features) => {
    expect(target).toBe("_blank");
    expect(features).toBeUndefined();
    opened.push(String(url));
    return null;
  });
});
afterEach(() => {
  cleanup();
  restoreClient();
});

test("GitHub install opens its existing URL directly from click, never from mount", async () => {
  const view = render(
    <OAuthConnectStep
      {...context("github_app")}
      projectId={PROJECT_ID}
      returnTo="/tester/demo/settings/connections"
    />,
  );
  expect(opened).toEqual([]);
  fireEvent.click(view.getByRole("button", { name: "Connect" }));
  expect(opened).toEqual([
    `/api/integrations/github/install?projectId=${PROJECT_ID}`,
  ]);
  await waitFor(() => {
    expect(view.getByRole("link").getAttribute("href")).toBe(opened[0] ?? null);
  });
});

test("Slack fresh API state, not stale props, determines success after a manual recheck", async () => {
  const existing = { id: "existing", kind: "slack", updatedAt: "old" };
  get.mockImplementation(() =>
    Promise.resolve({ data: [existing], error: null }),
  );
  const view = render(
    <OAuthConnectStep
      {...context("slack")}
      projectId={PROJECT_ID}
      returnTo="/tester/demo/settings/connections"
    />,
  );
  fireEvent.click(view.getByRole("button", { name: "Connect" }));
  expect(opened[0]).toContain("/api/integrations/slack/install?");
  expect(opened[0]).toContain(
    "returnTo=%2Ftester%2Fdemo%2Fsettings%2Fconnections",
  );
  await waitFor(() => {
    expect(
      view
        .getByRole("button", { name: "Check again" })
        .hasAttribute("disabled"),
    ).toBe(false);
  });
  fireEvent.click(view.getByRole("button", { name: "Check again" }));
  await waitFor(() => {
    expect(get).toHaveBeenCalledTimes(2);
  });
  expect(view.queryByText("Connected", { exact: true })).toBeNull();
  get.mockImplementation(() =>
    Promise.resolve({ data: [{ ...existing, updatedAt: "new" }], error: null }),
  );
  await waitFor(() => {
    expect(
      view
        .getByRole("button", { name: "Check again" })
        .hasAttribute("disabled"),
    ).toBe(false);
  });
  fireEvent.click(view.getByRole("button", { name: "Check again" }));
  await waitFor(() => {
    expect(view.getByText("Connected", { exact: true })).toBeTruthy();
  });
});

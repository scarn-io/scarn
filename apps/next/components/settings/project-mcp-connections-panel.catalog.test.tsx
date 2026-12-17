import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import {
  CONNECTION_ID,
  DATADOG_CONNECTOR,
  NOTION_CONNECTOR,
  OAUTH_METHOD,
  PLAYWRIGHT_CONNECTOR,
  apiState,
  buildConnection,
  buildConnector,
  cleanup,
  dialog,
  fireEvent,
  redirects,
  renderPanel,
  resetHarness,
  waitFor,
  within,
} from "./project-mcp-connections-panel-test-support";

setDefaultTimeout(15_000);

const CATALOG = [NOTION_CONNECTOR, DATADOG_CONNECTOR, PLAYWRIGHT_CONNECTOR];

const row = (view: ReturnType<typeof renderPanel>, label: string) =>
  within(view.getByRole("region", { name: `${label} connector` }));

/** Settings → Connections lists the connector catalog, one row per connector. */
describe("ProjectMcpConnectionsPanel connector catalog", () => {
  beforeEach(() => {
    resetHarness();
  });

  afterEach(() => {
    cleanup();
  });

  test("lists every connector in catalog order with its description", () => {
    const view = renderPanel(null, { connectors: CATALOG });

    const labels = view
      .getAllByRole("region", { name: /connector$/ })
      .map((region) => region.getAttribute("aria-label"));
    expect(labels).toEqual([
      "Notion connector",
      "Datadog connector",
      "Playwright connector",
    ]);
    expect(
      row(view, "Datadog").getByText("Query Datadog logs, metrics and traces."),
    ).toBeTruthy();
  });

  test("Datadog's row lists its key methods", () => {
    const view = renderPanel(null, { connectors: CATALOG });

    expect(
      row(view, "Datadog").getByText("Personal or service access token"),
    ).toBeTruthy();
    expect(
      row(view, "Datadog").getByText(
        "API and application keys (not recommended)",
      ),
    ).toBeTruthy();
  });

  test("Playwright says to set it up on each machine and offers no connect", () => {
    const view = renderPanel(null, { connectors: CATALOG });

    expect(
      row(view, "Playwright").getByText("Set on each machine"),
    ).toBeTruthy();
    expect(
      row(view, "Playwright").queryByRole("button", {
        name: "Connect Playwright",
      }),
    ).toBeNull();
  });

  test("the connect dialog shows Datadog's site picker before its methods, the first selected", async () => {
    const view = renderPanel(null, { connectors: CATALOG });

    fireEvent.click(
      row(view, "Datadog").getByRole("button", { name: "Connect Datadog" }),
    );

    const site = dialog(view).getByRole("combobox", { name: "Datadog site" });
    expect(site.textContent).toBe("US1");
    const methods = dialog(view).getByRole("radiogroup", {
      name: "Sign in with",
    });
    expect(
      site.compareDocumentPosition(methods) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const token = within(methods).getByRole("radio", {
      name: /Personal or service access token/,
    });
    expect((token as HTMLInputElement).checked).toBe(true);
    expect(
      await dialog(view).findByRole("button", { name: "Save connection" }),
    ).toBeTruthy();
    await waitFor(() => {
      expect(dialog(view).getByLabelText("Access token value")).toBeTruthy();
    });
  });

  test("an oauth method the operator hasn't configured shows why", () => {
    const view = renderPanel(null, {
      connectors: [
        buildConnector({
          id: "github",
          label: "GitHub",
          methods: [
            {
              ...OAUTH_METHOD,
              available: false,
              unavailableReason: "oauth_not_configured",
              unavailableMessage:
                "GitHub sign-in isn't set up on this Scarn server: its operator hasn't configured an OAuth client for it",
            },
          ],
          oauthStartable: false,
        }),
      ],
    });

    fireEvent.click(
      row(view, "GitHub").getByRole("button", { name: "Connect GitHub" }),
    );

    expect(
      dialog(view).getByText(
        "GitHub sign-in isn't set up on this Scarn server: its operator hasn't configured an OAuth client for it",
      ),
    ).toBeTruthy();
  });

  test("connecting with an option posts the chosen value", async () => {
    apiState.startResult = {
      data: {
        connectionId: CONNECTION_ID,
        authorizationUrl: "https://mcp.datadoghq.eu/authorize",
      },
      error: null,
    };
    const view = renderPanel(null, {
      connectors: [
        buildConnector({
          ...DATADOG_CONNECTOR,
          methods: [OAUTH_METHOD, ...DATADOG_CONNECTOR.methods],
          oauthStartable: true,
        }),
      ],
    });

    fireEvent.click(
      row(view, "Datadog").getByRole("button", { name: "Connect Datadog" }),
    );
    expect(
      dialog(view).getByRole("radio", {
        name: /Sign in with Datadog \(suggested\)/,
      }),
    ).toBeTruthy();
    fireEvent.mouseDown(
      dialog(view).getByRole("combobox", { name: "Datadog site" }),
    );
    fireEvent.click(view.getByRole("option", { name: "EU1" }));
    fireEvent.click(
      dialog(view).getByRole("button", { name: "Continue to Datadog" }),
    );

    await waitFor(() => {
      expect(redirects).toEqual(["https://mcp.datadoghq.eu/authorize"]);
    });
    expect(apiState.calls.filter((call) => call.route !== "secrets")).toEqual([
      {
        route: "start",
        body: { preset: "datadog", choices: { site: "datadoghq.eu" } },
      },
    ]);
  });

  test("a custom connection shows after the catalog", () => {
    const view = renderPanel(
      buildConnection({
        name: "slack",
        label: "Slack",
        preset: null,
        resource: "https://mcp.slack.com/mcp",
      }),
      { connectors: CATALOG },
    );

    const regions = view
      .getAllByRole("region")
      .map((region) => region.getAttribute("aria-label"));
    expect(regions.at(-1)).toBe("Slack connection");
  });

  test("a connector row counts the machines using their own key, with help on hover", async () => {
    const view = renderPanel(null, {
      connectors: [
        NOTION_CONNECTOR,
        { ...DATADOG_CONNECTOR, machineOverrides: 2 },
      ],
    });

    const note = row(view, "Datadog").getByText(
      "2 machines use their own key",
    );
    expect(row(view, "Notion").queryByText(/use(s)? (its|their) own key/)).toBe(
      null,
    );
    fireEvent.mouseOver(note);
    const tooltip = await view.findByRole("tooltip");
    expect(tooltip.textContent).toBe(
      "These machines call Datadog directly with keys in their .scarn/.env, skipping this project's connection.",
    );
  });

  test("a connected connector's card counts one machine using its own key", () => {
    const view = renderPanel(buildConnection(), {
      connectors: [{ ...NOTION_CONNECTOR, machineOverrides: 1 }],
    });

    expect(
      within(view.getByRole("region", { name: "Notion connection" })).getByText(
        "1 machine uses its own key",
      ),
    ).toBeTruthy();
  });

  test("read-only members see the catalog without connect actions", () => {
    const view = renderPanel(null, {
      connectors: CATALOG,
      permissions: ["secrets:read"],
    });

    expect(row(view, "Notion")).toBeTruthy();
    expect(view.queryAllByRole("button")).toHaveLength(0);
  });
});

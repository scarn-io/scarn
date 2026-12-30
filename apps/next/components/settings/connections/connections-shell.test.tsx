import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { installDom } from "@/tests/support/install-dom";
import type { ConnectContext, DialogStep } from "./connection-dialog";
import type {
  CapabilityActionsContext,
  CapabilityDetailsContext,
} from "./manage-step";
import type { PickerEntry } from "./pick-step";
import { buildAllServices } from "./connections-model";
import { connector, input, integration } from "./connections-model.fixtures";

installDom();
const { cleanup, fireEvent, render } = await import("@testing-library/react");
let query = "";
const path = "/owner/project/settings/connections";
const push = mock((href: string) => {
  query = href.split("?")[1] ?? "";
});
const replace = mock((href: string) => {
  query = href.split("?")[1] ?? "";
});
void mock.module("next/navigation", () => ({
  usePathname: () => path,
  useSearchParams: () => new URLSearchParams(query),
}));
void mock.module("./shallow-url", () => ({
  shallowPush: push,
  shallowReplace: replace,
}));
const { ConnectionsList, connectionHref, readConnectionStep } =
  await import("./connections-list");
const { ConnectionDialog } = await import("./connection-dialog");
const { PickStep } = await import("./pick-step");
const { ManageStep } = await import("./manage-step");

const details = mock(({ capability }: CapabilityDetailsContext) => (
  <div>Details: {String(capability.targets.length)} targets</div>
));
const actions = mock(({ onConnect, capability }: CapabilityActionsContext) => (
  <>
    <button
      onClick={() => {
        const method = capability.methods[0];
        if (method) onConnect(method);
      }}
    >
      Repair connection
    </button>
    <button>Disconnect</button>
  </>
));
const connect = mock(({ method, onBack, onConnected }: ConnectContext) => (
  <>
    <h2 id="connection-dialog-title">Flow: {method.id}</h2>
    <button onClick={onBack}>Back</button>
    <button onClick={onConnected}>Finish</button>
  </>
));
const slots = {
  renderConnect: connect,
  renderCapabilityDetails: details,
  renderCapabilityActions: actions,
};

describe("connections shell", () => {
  beforeEach(() => {
    query = "";
    push.mockClear();
    replace.mockClear();
    details.mockClear();
    actions.mockClear();
    connect.mockClear();
  });
  afterEach(cleanup);

  test("only connected services appear; disabled webhooks have an error badge", () => {
    const view = render(
      <ConnectionsList
        {...input({ integrations: [integration("github_token")] })}
        {...slots}
        canWrite
      />,
    );
    expect(
      view.getByRole("link", { name: /GitHub/ }).getAttribute("href"),
    ).toContain("service=github-app");
    expect(view.getByText("Webhooks off").className).toContain("MuiChip-label");
    expect(view.getByText("Webhooks off").parentElement?.className).toContain(
      "MuiChip-colorError",
    );
    expect(view.getByText("Needs attention")).toBeTruthy();
    expect(view.queryByText("Slack")).toBeNull();
    expect(
      view.getByRole("link", { name: "Add connection" }).getAttribute("href"),
    ).toContain("service=add");
  });

  test("project connectors are listed from your repo with their state badges", () => {
    const view = render(
      <ConnectionsList
        {...input({
          connectors: [
            connector({
              id: "acme-docs",
              label: "Acme Docs",
              source: "project",
            }),
            connector({
              id: "old-docs",
              label: "Old Docs",
              source: "project",
              orphaned: true,
            }),
            connector({
              id: "local-docs",
              label: "Local Docs",
              source: "project",
              auth: [],
              signsIn: false,
              isSetOnEachMachine: true,
            }),
          ],
        })}
        {...slots}
        canWrite
      />,
    );
    expect(view.getAllByText("From your repo")).toHaveLength(3);
    expect(view.getByText("No longer in code")).toBeTruthy();
    expect(view.getByText("Set on each machine")).toBeTruthy();
    expect(
      view.getByRole("link", { name: /Acme Docs/ }).getAttribute("href"),
    ).toContain("service=project-acme-docs");
  });

  test("empty state and read-only list omit Add", () => {
    const view = render(
      <ConnectionsList {...input()} {...slots} canWrite={false} />,
    );
    expect(view.getByText(/Nothing connected yet/)).toBeTruthy();
    expect(view.queryByRole("link", { name: "Add connection" })).toBeNull();
  });

  test("read-only deep links show all details, even when requesting a connect step", () => {
    query =
      "service=github-app&connectionCapability=webhooks&connectionMethod=github_app";
    const view = render(
      <ConnectionsList
        {...input({ integrations: [integration("github_token")] })}
        {...slots}
        canWrite={false}
      />,
    );
    expect(view.getByText("Details: 1 targets")).toBeTruthy();
    expect(view.getByText("Webhooks are off")).toBeTruthy();
    expect(
      view.queryByRole("button", { name: /Connect|Disconnect|Repair/ }),
    ).toBeNull();
    expect(actions).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  test("picker searches accounts, filters capabilities, and explains unavailable services", () => {
    const services = buildAllServices(
      input({ integrations: [integration()], slackConfigured: false }),
    );
    const onPick = mock((entry: PickerEntry) => entry);
    const onQueryChange = mock();
    const onFilterChange = mock();
    const props = {
      services,
      onPick,
      onQueryChange,
      onFilterChange,
      onClose: () => {},
      customConnection: <button>Add custom MCP server</button>,
    };
    const view = render(<PickStep {...props} query="" filter="all" />);
    expect(
      view
        .getByRole("button", { name: /Slack.*Not available on this server/ })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      view.getByRole("button", { name: "Add custom MCP server" }),
    ).toBeTruthy();
    fireEvent.change(view.getByRole("textbox"), { target: { value: "acme" } });
    expect(onQueryChange).toHaveBeenCalledWith("acme");
    fireEvent.click(view.getByRole("button", { name: "Tools" }));
    expect(onFilterChange).toHaveBeenCalledWith("tools");
    view.rerender(<PickStep {...props} query="ACME" filter="webhooks" />);
    expect(view.getByRole("button", { name: /GitHub/ })).toBeTruthy();
    expect(view.queryByText("Slack")).toBeNull();
    fireEvent.click(view.getByRole("button", { name: /GitHub/ }));
    expect(onPick.mock.calls[0]?.[0].row.key).toBe("github-app");
    view.rerender(<PickStep {...props} query="ACME" filter="tools" />);
    expect(view.getByText("No service matches.")).toBeTruthy();
  });

  test("management dispatches the exact selected method and preserves capability targets", () => {
    const row = buildAllServices(input())[0];
    if (!row) throw new Error("Missing GitHub");
    const onConnect = mock();
    const view = render(
      <ManageStep
        row={row}
        canWrite
        onClose={() => {}}
        onConnect={onConnect}
        renderCapabilityDetails={details}
        renderCapabilityActions={actions}
      />,
    );
    fireEvent.click(
      view.getByRole("button", { name: "Connect — Personal access token" }),
    );
    expect(onConnect).toHaveBeenCalledWith(
      row.capabilities[0],
      row.capabilities[0]?.methods.find(
        (method) => method.id === "github_token",
      ),
    );
    expect(details.mock.calls[0]?.[0].capability).toBe(row.capabilities[0]);
  });

  test("one controlled dialog selects methods and dispatches connect/back/completion slots", () => {
    const services = buildAllServices(input());
    const onNavigate = mock();
    const base = {
      services,
      canWrite: true,
      query: "",
      filter: "all" as const,
      onNavigate,
      onClose: () => {},
      onQueryChange: () => {},
      onFilterChange: () => {},
      ...slots,
    };
    const current: DialogStep = {
      step: "connect",
      serviceKey: "github-app",
      capability: "webhooks",
      from: "pick",
    };
    const view = render(<ConnectionDialog {...base} current={current} />);
    fireEvent.click(
      view.getByRole("button", { name: "Personal access token" }),
    );
    expect(onNavigate).toHaveBeenLastCalledWith({
      ...current,
      methodId: "github_token",
    });
    view.rerender(
      <ConnectionDialog
        {...base}
        current={{ ...current, methodId: "github_token" }}
      />,
    );
    expect(view.getAllByRole("dialog")).toHaveLength(1);
    expect(connect.mock.calls.at(-1)?.[0].method.id).toBe("github_token");
    fireEvent.click(view.getByRole("button", { name: "Back" }));
    expect(onNavigate).toHaveBeenLastCalledWith({ step: "pick" });
    fireEvent.click(view.getByRole("button", { name: "Finish" }));
    expect(onNavigate).toHaveBeenLastCalledWith({
      step: "manage",
      serviceKey: "github-app",
    });
  });

  test("URL state preserves other params; deep-link close replaces instead of leaving the page", () => {
    query = "unrelated=keep&service=github-app&connectionFilter=tools";
    const view = render(
      <ConnectionsList
        {...input({ integrations: [integration()] })}
        {...slots}
        canWrite
      />,
    );
    expect(view.getByRole("dialog")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Close" }));
    expect(replace).toHaveBeenCalledWith(
      `${path}?unrelated=keep&connectionFilter=tools`,
    );
    expect(push).not.toHaveBeenCalled();
    view.rerender(<ConnectionsList {...input()} {...slots} canWrite />);
    expect(view.queryByRole("dialog")).toBeNull();
  });

  test("service links preserve params and a Back-restored URL closes the controlled dialog", () => {
    query = "keep=1";
    const props = {
      ...input({ integrations: [integration()] }),
      ...slots,
      canWrite: true,
    };
    const view = render(<ConnectionsList {...props} />);
    const href = view
      .getByRole("link", { name: /GitHub/ })
      .getAttribute("href");
    expect(href).toBe(`${path}?keep=1&service=github-app`);
    const previous = query;
    query = href?.split("?")[1] ?? "";
    view.rerender(<ConnectionsList {...props} />);
    expect(view.getByRole("dialog")).toBeTruthy();
    query = previous;
    view.rerender(<ConnectionsList {...props} />);
    expect(view.queryByRole("dialog")).toBeNull();
    const next = connectionHref(
      path,
      new URLSearchParams("keep=1&service=github-app"),
      {
        step: "connect",
        serviceKey: "github-app",
        capability: "tools",
        methodId: "github",
        from: "manage",
      },
    );
    expect(
      readConnectionStep(new URL(next, "http://localhost").searchParams),
    ).toEqual({
      step: "connect",
      serviceKey: "github-app",
      capability: "tools",
      methodId: "github",
      from: "manage",
    });
  });

  test("typing a search and opening a service stay client-side, without a server navigation", () => {
    query = "service=add";
    const props = {
      ...input({ integrations: [integration()] }),
      ...slots,
      canWrite: true,
    };
    const view = render(<ConnectionsList {...props} />);
    fireEvent.change(view.getByRole("textbox"), { target: { value: "g" } });
    expect(replace).toHaveBeenLastCalledWith(
      `${path}?service=add&connectionSearch=g`,
    );
    query = "";
    view.rerender(<ConnectionsList {...props} />);
    const row = view.getByRole("link", { name: /GitHub/ });
    const notPrevented = fireEvent.click(row);
    expect(notPrevented).toBe(false);
    expect(push).toHaveBeenLastCalledWith(`${path}?service=github-app`);
    push.mockClear();
    expect(fireEvent.click(row, { metaKey: true })).toBe(true);
    expect(push).not.toHaveBeenCalled();
  });

  test("picker navigation pushes and URL-backed search/filter preserve each other", () => {
    query = "keep=1&service=add&connectionSearch=Git&connectionFilter=webhooks";
    const props = { ...input(), ...slots, canWrite: true };
    const view = render(<ConnectionsList {...props} />);
    fireEvent.click(view.getByRole("button", { name: "Tools" }));
    expect(new URLSearchParams(query).get("connectionSearch")).toBe("Git");
    expect(new URLSearchParams(query).get("connectionFilter")).toBe("tools");
    query = "keep=1&service=add&connectionSearch=Git&connectionFilter=webhooks";
    view.rerender(<ConnectionsList {...props} />);
    fireEvent.click(view.getByRole("button", { name: /GitHub/ }));
    expect(push).toHaveBeenCalled();
    expect(readConnectionStep(new URLSearchParams(query))).toEqual({
      step: "connect",
      serviceKey: "github-app",
      capability: "webhooks",
      from: "pick",
    });
    expect(new URLSearchParams(query).get("keep")).toBe("1");
  });
});

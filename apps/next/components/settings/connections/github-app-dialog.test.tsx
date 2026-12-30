import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { installDom } from "@/tests/support/install-dom";
import type { ConnectContext } from "./connection-dialog";
import type { ConnectionsInput } from "./connections-model";
import { fixtureId, input, integration } from "./connections-model.fixtures";

installDom();
const { cleanup, fireEvent, render, within } =
  await import("@testing-library/react");
let query = "";
const navigate = (href: string) => {
  query = href.split("?")[1] ?? "";
};
void mock.module("next/navigation", () => ({
  usePathname: () => "/owner/project/settings/connections",
  useSearchParams: () => new URLSearchParams(query),
}));
void mock.module("./shallow-url", () => ({
  shallowPush: navigate,
  shallowReplace: navigate,
}));
const { ConnectionsList, readConnectionStep } =
  await import("./connections-list");

const SETTINGS_URL = "https://github.com/settings/installations/123";

const app = (
  missingPermissions: { permission: string; level: "read" | "write" }[] = [],
) => {
  const base = integration();
  if (base.kind !== "github_app") throw new Error("Expected App");
  return {
    ...base,
    repoAccess: {
      contents: "write" as const,
      installationSettingsUrl: SETTINGS_URL,
      missingPermissions,
    },
  };
};

const automation = (key: string, event: string) =>
  ({
    key,
    title: `${key} title`,
    enabled: true,
    latestVersion: { document: { rules: [{ event }] } },
  }) as unknown as ConnectionsInput["automations"][number];

const show = (overrides: Partial<ConnectionsInput> = {}, canWrite = true) => {
  query = "service=github-app";
  const view = render(
    <ConnectionsList
      {...input(overrides)}
      canWrite={canWrite}
      renderConnect={({ method }: ConnectContext) => (
        <div>Flow: {method.id}</div>
      )}
      renderCapabilityDetails={() => null}
      renderCapabilityActions={() => null}
    />,
  );
  return { view, dialog: within(view.getByRole("dialog")) };
};

const entryNames = (dialog: ReturnType<typeof show>["dialog"]) =>
  within(dialog.getByRole("region", { name: "Webhooks and operations" }))
    .getAllByRole("listitem")
    .map((item) => item.getAttribute("aria-label"));

beforeEach(() => {
  query = "";
});
afterEach(cleanup);

describe("GitHub App dialog", () => {
  test("not installed: the install CTA opens the App install flow", () => {
    const { dialog } = show();
    fireEvent.click(
      dialog.getByRole("button", { name: "Connect — Install app" }),
    );
    expect(readConnectionStep(new URLSearchParams(query))).toEqual({
      step: "connect",
      serviceKey: "github-app",
      capability: "webhooks",
      methodId: "github_app",
      from: "manage",
    });
  });

  test("token only: still offers installing the App", () => {
    const { dialog } = show({ integrations: [integration("github_token")] });
    fireEvent.click(
      dialog.getByRole("button", { name: "Install the GitHub App" }),
    );
    expect(new URLSearchParams(query).get("connectionMethod")).toBe(
      "github_app",
    );
  });

  test("installed: manage on GitHub, the Also line and no pending warning", () => {
    const { dialog } = show({ integrations: [app()] });
    expect(
      dialog
        .getByRole("link", { name: "Manage the App on GitHub" })
        .getAttribute("href"),
    ).toBe(SETTINGS_URL);
    expect(
      dialog.getByText("Also: clone and push repositories · import issues"),
    ).toBeTruthy();
    expect(dialog.getByText("6 webhooks · 27 operations")).toBeTruthy();
    expect(dialog.queryByText(/Waiting for approval/)).toBeNull();
    expect(dialog.queryByText("Needs approval")).toBeNull();
  });

  test("pending permissions: a Review link and needs-approval marks on the operations that wait", () => {
    const { dialog } = show({
      integrations: [app([{ permission: "checks", level: "write" }])],
    });
    expect(
      dialog.getByText(/Waiting for approval: checks \(write\)/),
    ).toBeTruthy();
    expect(
      dialog.getByRole("link", { name: "Review" }).getAttribute("href"),
    ).toBe(SETTINGS_URL);
    const list = within(
      dialog.getByRole("region", { name: "Webhooks and operations" }),
    );
    const create = within(
      list.getByRole("listitem", { name: "create_check_run" }),
    );
    expect(create.getByText("checks: write")).toBeTruthy();
    expect(create.getByText("Needs approval")).toBeTruthy();
    const read = within(list.getByRole("listitem", { name: "get_check_run" }));
    expect(read.getByText("Needs approval")).toBeTruthy();
    const issue = within(list.getByRole("listitem", { name: "get_issue" }));
    expect(issue.getByText("issues: read")).toBeTruthy();
    expect(issue.queryByText("Needs approval")).toBeNull();
  });

  test("a pending read marks read operations but not that permission's writes", () => {
    const { dialog } = show({
      integrations: [app([{ permission: "issues", level: "read" }])],
    });
    const list = within(
      dialog.getByRole("region", { name: "Webhooks and operations" }),
    );
    expect(
      within(list.getByRole("listitem", { name: "get_issue" })).getByText(
        "Needs approval",
      ),
    ).toBeTruthy();
    expect(
      within(list.getByRole("listitem", { name: "create_issue" })).queryByText(
        "Needs approval",
      ),
    ).toBeNull();
    expect(
      within(list.getByRole("listitem", { name: "issues" })).getByText(
        "Needs approval",
      ),
    ).toBeTruthy();
  });

  test("one list of webhooks and operations, each with its permission", () => {
    const { dialog } = show({ integrations: [app()] });
    const names = entryNames(dialog);
    expect(names).toHaveLength(33);
    expect(names.slice(0, 6)).toEqual([
      "issues",
      "issue_comment",
      "pull_request",
      "workflow_run",
      "check_suite",
      "check_run",
    ]);
    const webhook = within(
      dialog.getByRole("listitem", { name: "check_suite" }),
    );
    expect(webhook.getByText("Webhook")).toBeTruthy();
    expect(webhook.getByText("checks: read")).toBeTruthy();
    const operation = within(
      dialog.getByRole("listitem", { name: "rerun_failed_jobs" }),
    );
    expect(operation.getByText("POST")).toBeTruthy();
    expect(operation.getByText("actions: write")).toBeTruthy();
  });

  test("search narrows the list by name, description or permission", () => {
    const { dialog } = show({ integrations: [app()] });
    const search = dialog.getByRole("textbox", {
      name: "Search webhooks and operations",
    });
    fireEvent.change(search, { target: { value: "check_run" } });
    const names = entryNames(dialog);
    for (const name of [
      "create_check_run",
      "update_check_run",
      "get_check_run",
      "list_check_runs_for_ref",
    ]) {
      expect(names).toContain(name);
    }
    expect(names).not.toContain("get_issue");
    fireEvent.change(search, { target: { value: "actions" } });
    const actionNames = entryNames(dialog);
    expect(actionNames).toContain("workflow_run");
    expect(actionNames).toContain("rerun_failed_jobs");
    fireEvent.change(search, { target: { value: "no such thing" } });
    expect(dialog.getByText("No webhook or operation matches.")).toBeTruthy();
  });

  test("All / Read / Write filters by the level each entry needs", () => {
    const { dialog } = show({ integrations: [app()] });
    fireEvent.click(dialog.getByRole("button", { name: "Write" }));
    const writes = entryNames(dialog);
    expect(writes).toContain("create_check_run");
    expect(writes).not.toContain("get_check_run");
    expect(writes).not.toContain("issues");
    fireEvent.click(dialog.getByRole("button", { name: "Read" }));
    const reads = entryNames(dialog);
    expect(reads).toContain("get_check_run");
    expect(reads).toContain("issues");
    expect(reads).not.toContain("create_check_run");
    expect(reads.length + writes.length).toBe(33);
    fireEvent.click(dialog.getByRole("button", { name: "All" }));
    expect(entryNames(dialog)).toHaveLength(33);
  });

  test("used by lists GitHub automations and steps that mount the App", () => {
    const { dialog } = show({
      integrations: [app()],
      automations: [
        automation("triage", "integrations.github.issues"),
        automation("chat", "integrations.slack.app_mention"),
      ],
      steps: [
        { key: "review", name: "Review", connectorIds: ["github-app"] },
        { key: "notes", name: "Notes", connectorIds: ["github-mcp"] },
      ],
    });
    const usedBy = within(dialog.getByRole("region", { name: "Used by" }));
    expect(usedBy.getByText("Automation: triage title")).toBeTruthy();
    expect(usedBy.getByText("Step: Review (review)")).toBeTruthy();
    expect(usedBy.queryByText(/chat title/)).toBeNull();
    expect(usedBy.queryByText(/Notes/)).toBeNull();
  });

  test("used by says so when nothing uses the App", () => {
    const { dialog } = show({ integrations: [app()] });
    expect(
      within(dialog.getByRole("region", { name: "Used by" })).getByText(
        "No automation or step uses the GitHub App yet.",
      ),
    ).toBeTruthy();
  });

  test("read-only members see the list but no install actions", () => {
    const { dialog } = show(
      {
        integrations: [
          app(),
          { ...app(), id: fixtureId(9), installationId: "456" },
        ],
      },
      false,
    );
    expect(dialog.queryByRole("button", { name: /Install/ })).toBeNull();
    expect(
      dialog.getAllByRole("link", { name: /Manage installation/ }),
    ).toHaveLength(2);
    expect(entryNames(dialog)).toHaveLength(33);
  });

  test("a legacy ?service=github link opens the GitHub App row", () => {
    expect(readConnectionStep(new URLSearchParams("service=github"))).toEqual({
      step: "manage",
      serviceKey: "github-app",
    });
    expect(
      readConnectionStep(
        new URLSearchParams(
          "service=github&connectionCapability=webhooks&connectionMethod=github_app",
        ),
      ),
    ).toMatchObject({ step: "connect", serviceKey: "github-app" });
  });
});

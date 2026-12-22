import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { installDom } from "@/tests/support/install-dom";
import { ProjectRouteProvider } from "@/components/project-route-context";
import type { ProjectDeliveries } from "@/components/integrations/project-event-api";

let query = "";
let pushed = "";
let fail = false;
let calls: unknown[] = [];
let pending = false;
const result: ProjectDeliveries = {
  items: [
    {
      id: "delivery",
      source: "github",
      event: "workflow_run",
      action: "completed",
      status: "processed",
      reason: null,
      receivedAt: "2026-12-01T10:00:00Z",
      processedAt: null,
      dispatches: [
        {
          automationId: "automation",
          ruleKey: "ci-failed",
          outcome: "started",
          reason: "matched",
          taskId: "task-id",
          runId: "run-id",
        },
      ],
    },
  ],
  nextOffset: 30,
};
let data = result;
void mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: (value: string) => {
      pushed = value;
    },
  }),
  usePathname: () => "/owner/repo/settings/deliveries",
  useSearchParams: () => new URLSearchParams(query),
}));
void mock.module("@/components/integrations/project-event-api", () => ({
  loadProjectDeliveries: (
    _projectId: string,
    filters: {
      source?: string;
      event?: string;
      status?: string;
      offset: number;
    },
  ) => {
    calls.push(filters);
    if (fail) return Promise.reject(new Error("unavailable"));
    if (pending) return new Promise(() => {});
    return Promise.resolve(data);
  },
}));
const { ProjectDeliveriesPanel, deliveryFilters, deliveryQuery } =
  await import("./project-deliveries-panel");
function page(isMember = true, permissions = ["executions:read"]) {
  return (
    <ProjectRouteProvider
      username="owner"
      projectSlug="repo"
      projectId="project-id"
      isMember={isMember}
      permissions={permissions}
    >
      <ProjectDeliveriesPanel projectId="project-id" />
    </ProjectRouteProvider>
  );
}

describe("project deliveries", () => {
  beforeEach(() => {
    installDom();
    query = "";
    pushed = "";
    calls = [];
    fail = false;
    pending = false;
    data = result;
  });
  afterEach(cleanup);

  test("filters preserve each other, reset pagination and bound offset", () => {
    expect(
      deliveryQuery(
        new URLSearchParams("source=github&event=workflow_run&offset=30"),
        "status",
        "failed",
      ),
    ).toBe("source=github&event=workflow_run&status=failed");
    expect(
      deliveryQuery(
        new URLSearchParams("source=github&status=failed"),
        "source",
        "",
      ),
    ).toBe("status=failed");
    for (const offset of ["-1", "10001", "Infinity", "0.5", "bad"]) {
      expect(deliveryFilters(new URLSearchParams({ offset })).offset).toBe(0);
    }
    expect(
      deliveryFilters(
        new URLSearchParams(
          "source=other&status=other&event=workflow_run&offset=60",
        ),
      ),
    ).toEqual({ event: "workflow_run", offset: 60 });
  });

  test("loads URL filters, shows event metadata, dispatch and project-safe links", async () => {
    query = "source=github&event=workflow_run&status=processed";
    const view = render(page());
    await waitFor(() => {
      expect(view.getByText("ci-failed · started · matched")).toBeTruthy();
    });
    expect(calls).toEqual([
      {
        source: "github",
        event: "workflow_run",
        status: "processed",
        offset: 0,
      },
    ]);
    expect(view.getByText("github · workflow_run · completed")).toBeTruthy();
    expect(
      view.getByRole("link", { name: "Settings" }).getAttribute("href"),
    ).toBe("/owner/repo/settings/connections");
    expect(
      view.getByRole("link", { name: "Task →" }).getAttribute("href"),
    ).toBe("/owner/repo/runs/tasks/task-id");
    expect(view.getByRole("link", { name: "Run →" }).getAttribute("href")).toBe(
      "/owner/repo/runs/run-id",
    );
    expect(
      view.getByRole("link", { name: "Older →" }).getAttribute("href"),
    ).toContain("source=github&event=workflow_run&status=processed&offset=30");
  });

  test("event filter is URL-backed and keeps source/status", async () => {
    query = "source=github&status=failed&offset=60";
    const view = render(page());
    await waitFor(() => {
      expect(view.getByText("ci-failed · started · matched")).toBeTruthy();
    });
    fireEvent.change(view.getByRole("textbox", { name: "Event" }), {
      target: { value: "check_run" },
    });
    fireEvent.click(view.getByRole("button", { name: "Apply" }));
    expect(pushed).toBe(
      "/owner/repo/settings/deliveries?source=github&status=failed&event=check_run",
    );
    fireEvent.click(view.getByRole("button", { name: "Clear filters" }));
    expect(pushed).toBe("/owner/repo/settings/deliveries");
  });

  test("uses returned nextOffset and ends pagination when null", async () => {
    query = "source=slack&offset=60";
    data = { ...result, nextOffset: 97 };
    const view = render(page());
    await waitFor(() => {
      expect(view.getByRole("link", { name: "Older →" })).toBeTruthy();
    });
    expect(
      view.getByRole("link", { name: "Older →" }).getAttribute("href"),
    ).toContain("source=slack&offset=97");
    expect(
      view.getByRole("link", { name: "← Newer" }).getAttribute("href"),
    ).toContain("offset=30");
    data = { ...result, nextOffset: null };
    fireEvent.click(view.getByRole("button", { name: "Refresh" }));
    await waitFor(() => {
      expect(view.queryByRole("link", { name: "Older →" })).toBeNull();
    });
  });

  test("shows loading, honest empty state and filter-specific empty state", async () => {
    pending = true;
    const view = render(page());
    expect(view.getByRole("status").textContent).toBe("Loading deliveries…");
    view.unmount();
    pending = false;
    data = { items: [], nextOffset: null };
    const empty = render(page());
    await waitFor(() => {
      expect(empty.getByText(/Inbound events for this project's/)).toBeTruthy();
    });
    empty.unmount();
    query = "source=github";
    const filtered = render(page());
    await waitFor(() => {
      expect(
        filtered.getByText(/No deliveries match these filters/),
      ).toBeTruthy();
    });
  });

  test("error retries without presenting an empty success state", async () => {
    fail = true;
    const view = render(page());
    await waitFor(() => {
      expect(view.getByRole("alert")).toBeTruthy();
    });
    expect(view.queryByText("No deliveries")).toBeNull();
    fail = false;
    fireEvent.click(view.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(view.getByText("ci-failed · started · matched")).toBeTruthy();
    });
    expect(calls.length).toBe(2);
  });

  test("empty dispatch does not claim that no rule matched", async () => {
    const delivery = result.items[0];
    if (!delivery) throw new Error("Missing delivery fixture");
    data = { items: [{ ...delivery, dispatches: [] }], nextOffset: null };
    const view = render(page());
    await waitFor(() => {
      expect(view.getByText("No dispatch outcomes recorded.")).toBeTruthy();
    });
    expect(view.queryByText(/no matching rule/i)).toBeNull();
  });

  test("nonmembers and members without permission never load privileged metadata", async () => {
    for (const [isMember, permissions] of [
      [false, ["executions:read"]],
      [true, []],
    ] as const) {
      const view = render(page(isMember, [...permissions]));
      await Promise.resolve();
      expect(calls.length).toBe(0);
      expect(view.queryByRole("link", { name: "Settings" })).toBeNull();
      view.unmount();
    }
  });
});

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import {
  CONNECTION_ID,
  apiState,
  buildCandidate,
  buildConnection,
  cleanup,
  dialog,
  fireEvent,
  problem,
  NOTION_CONNECTOR,
  navigationState,
  resetHarness,
  waitFor,
  within,
} from "./project-mcp-connections-panel-test-support";
import { renderConnections } from "./connections/key-parity-test-support";

const renderConnection = (
  connection = buildConnection(),
  permissions = ["secrets:read", "secrets:write", "settings:write"],
) =>
  renderConnections(
    "service=notion",
    { mcpConnections: [connection], connectors: [NOTION_CONNECTOR] },
    permissions,
  );

const STEP_ID = "0198f2c4-0000-7000-8000-000000000003";
const usage = {
  steps: [
    {
      id: STEP_ID,
      key: "notion-review",
      name: "Review Notion",
      pipelines: [{ id: "pipeline", key: "review", name: "Review pipeline" }],
    },
  ],
  liveRuns: 3,
};

describe("managed connection usage impact", () => {
  beforeEach(resetHarness);
  afterEach(cleanup);

  test.each(["disconnect", "reconnect"] as const)(
    "%s shows live impact and a step-library deep link",
    async (mode) => {
      apiState.usageResult = Promise.resolve({ data: usage, error: null });
      const view = renderConnection(
        buildConnection(
          mode === "reconnect"
            ? {
                state: "ready_with_pending_reconnect",
                candidate: buildCandidate(),
              }
            : {},
        ),
      );
      if (mode === "disconnect") {
        fireEvent.click(view.getByRole("button", { name: "Disconnect notion" }));
      }
      const impact =
        mode === "disconnect"
          ? dialog(view)
          : within(
              view.getByRole("region", { name: "Confirm Notion connection" }),
            );
      expect(
        await impact.findByText(
          mode === "disconnect"
            ? "Used by 1 steps. 3 running steps."
            : "Used by 1 steps. 3 running steps will fail and won't retry.",
        ),
      ).toBeTruthy();
      const href = impact
        .getByRole("link", { name: "Review Notion (notion-review)" })
        .getAttribute("href");
      expect(href).toBe(`/tester/demo/pipelines?stepDefinitionId=${STEP_ID}`);
      expect(impact.getByText(/Review pipeline/)).toBeTruthy();
      expect(apiState.usageCalls).toEqual(
        mode === "disconnect" ? [CONNECTION_ID] : [CONNECTION_ID, CONNECTION_ID],
      );
    },
  );

  test("loading never implies zero usage", () => {
    apiState.usageResult = new Promise(() => undefined);
    const view = renderConnection();
    fireEvent.click(view.getByRole("button", { name: "Disconnect notion" }));
    expect(dialog(view).getByText("Loading connection usage…")).toBeTruthy();
    expect(dialog(view).queryByText(/Used by 0/)).toBeNull();
  });

  test("failure hides server details and supports retry", async () => {
    apiState.usageResult = Promise.resolve({
      data: null,
      error: problem(404, "NOT_FOUND", "secret token must never be shown"),
    });
    const view = renderConnection();
    fireEvent.click(view.getByRole("button", { name: "Disconnect notion" }));
    expect(await dialog(view).findByText(/impact is unknown/)).toBeTruthy();
    expect(view.queryByText(/secret token/)).toBeNull();
    expect(view.queryByText(/Used by 0/)).toBeNull();
    apiState.usageResult = Promise.resolve({ data: usage, error: null });
    fireEvent.click(dialog(view).getByRole("button", { name: "Retry usage" }));
    expect(await dialog(view).findByText(/3 running steps/)).toBeTruthy();
  });

  test("closing and reopening discards an old in-flight response", async () => {
    let resolveOld!: (value: { data: typeof usage; error: null }) => void;
    apiState.usageResult = new Promise((resolve) => {
      resolveOld = resolve;
    });
    const view = renderConnection();
    fireEvent.click(dialog(view).getByRole("button", { name: "Close" }));
    view.navigate();
    await waitFor(() => {
      expect(view.queryByRole("dialog")).toBeNull();
    });
    apiState.usageResult = Promise.resolve({
      data: { steps: [], liveRuns: 7 },
      error: null,
    });
    navigationState.search = "service=notion";
    view.navigate();
    expect(await dialog(view).findByText(/7 running steps/)).toBeTruthy();
    resolveOld({ data: usage, error: null });
    await waitFor(() => {
      expect(dialog(view).queryByText(/3 running steps/)).toBeNull();
      expect(dialog(view).getByText(/7 running steps/)).toBeTruthy();
    });
  });

  test("a member without secrets permissions sees read-only usage but no admin impact", async () => {
    apiState.usageResult = Promise.resolve({ data: usage, error: null });
    const view = renderConnection(
      buildConnection({
        state: "ready_with_pending_reconnect",
        candidate: buildCandidate(),
      }),
      [],
    );
    expect(
      await dialog(view).findByText("Used by 1 steps. 3 running steps."),
    ).toBeTruthy();
    expect(view.queryByText(/will fail and won't retry/)).toBeNull();
    expect(view.queryByRole("button", { name: "Confirm" })).toBeNull();
    expect(apiState.usageCalls).toEqual([CONNECTION_ID]);
  });

  test("reloading a changed connection never reuses the old connection's impact", async () => {
    let resolveOld!: (value: { data: typeof usage; error: null }) => void;
    apiState.usageResult = new Promise((resolve) => {
      resolveOld = resolve;
    });
    const view = renderConnection();
    const replacementId = parseUuidV7("0198f2c4-0000-7000-8000-000000000009");
    apiState.usageResult = Promise.resolve({
      data: { steps: [], liveRuns: 8 },
      error: null,
    });
    view.navigate({
      mcpConnections: [buildConnection({ id: replacementId })],
    });
    expect(await view.findByText(/8 running steps/)).toBeTruthy();
    resolveOld({ data: usage, error: null });
    await waitFor(() => {
      expect(view.queryByText(/3 running steps/)).toBeNull();
      expect(view.getByText(/8 running steps/)).toBeTruthy();
      expect(apiState.usageCalls).toEqual([CONNECTION_ID, replacementId]);
    });
  });
});

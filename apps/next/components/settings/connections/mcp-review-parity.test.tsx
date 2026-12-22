import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  apiState,
  awaitingFirstConfirmation,
  buildCandidate,
  buildConnection,
  CANDIDATE_ID,
  cleanup,
  CONNECTION_ID,
  dialog,
  DISCLOSURE,
  fireEvent,
  NOTION_CONNECTOR,
  NOTION_PRESET,
  problem,
  resetHarness,
  waitFor,
  within,
} from "../project-mcp-connections-panel-test-support";
import { renderConnections } from "./key-parity-test-support";

beforeEach(resetHarness);
afterEach(cleanup);

const manage = (
  connection = awaitingFirstConfirmation(),
  permissions?: string[],
) =>
  renderConnections(
    "service=notion",
    {
      mcpConnections: [connection],
      connectors: [NOTION_CONNECTOR],
      presets: [NOTION_PRESET],
    },
    permissions,
  );

test("first candidate review discloses account and permissions; Confirm echoes its concurrency guards", async () => {
  apiState.confirmResult = { data: buildConnection(), error: null };
  const view = manage();
  const review = within(
    dialog(view).getByRole("region", { name: "Confirm Notion connection" }),
  );
  expect(review.getByText(DISCLOSURE)).toBeTruthy();
  expect(
    review.getByText("Connected as Ada Lovelace in Analytical Engines"),
  ).toBeTruthy();
  expect(review.getByText("read")).toBeTruthy();
  expect(review.getByText("write")).toBeTruthy();
  fireEvent.click(review.getByRole("button", { name: "Confirm" }));
  await waitFor(() => {
    expect(
      dialog(view).queryByRole("region", { name: "Confirm Notion connection" }),
    ).toBeNull();
  });
  expect(apiState.calls).toEqual([
    {
      route: "confirm",
      connectionId: CONNECTION_ID,
      body: {
        candidateId: CANDIDATE_ID,
        fingerprint: "fp-123",
        expectedVersion: 4,
      },
    },
  ]);
  expect(
    dialog(view).getByText("Connected as Ada Lovelace in Analytical Engines"),
  ).toBeTruthy();
});

test("reconnect review identifies the previous account, unknown identity, and added/removed scopes", () => {
  const view = manage(
    buildConnection({
      state: "ready_with_pending_reconnect",
      candidate: buildCandidate({
        account: {
          userName: "Ada Lovelace",
          workspaceName: "Difference Engines",
          identityVerified: false,
        },
        grantedScopes: ["read", "comment"],
        sameIdentityAsActive: "unknown",
      }),
    }),
  );
  const review = within(
    dialog(view).getByRole("region", { name: "Confirm Notion connection" }),
  );
  expect(
    review.getByText(/can't verify this is the same account/),
  ).toBeTruthy();
  expect(
    review.getByText("Was: Connected as Ada Lovelace in Analytical Engines"),
  ).toBeTruthy();
  expect(review.getByText("Adds permissions: comment")).toBeTruthy();
  expect(review.getByText("Removes permissions: write")).toBeTruthy();
  expect(
    review.getByText(/Until you confirm, the current connection keeps working/),
  ).toBeTruthy();
  expect(
    dialog(view).queryByRole("button", { name: "Reconnect notion" }),
  ).toBeNull();
});

test("a different-account reconnect warns explicitly", () => {
  const view = manage(
    buildConnection({
      state: "ready_with_pending_reconnect",
      candidate: buildCandidate({ sameIdentityAsActive: false }),
    }),
  );
  expect(
    dialog(view).getByText(
      "This is a different Notion account from the current connection.",
    ),
  ).toBeTruthy();
});

test("first connection with unverified identity warns that the account is unknown", () => {
  const view = manage({
    ...awaitingFirstConfirmation(),
    candidate: buildCandidate({
      account: { userName: null, workspaceName: null, identityVerified: false },
    }),
  });
  expect(
    dialog(view).getByText(
      /didn't fully identify this account, so Scarn can't verify which account it is/,
    ),
  ).toBeTruthy();
});

test.each([false, true])(
  "cancelling a candidate preserves the active grant when present (%s)",
  async (reconnect) => {
    const initial = reconnect
      ? buildConnection({
          state: "ready_with_pending_reconnect",
          candidate: buildCandidate(),
        })
      : awaitingFirstConfirmation();
    apiState.cancelResult = {
      data: reconnect
        ? buildConnection()
        : buildConnection({
            state: "disconnected",
            account: null,
            connectedBy: null,
            grantedScopes: [],
            reconnectBy: null,
          }),
      error: null,
    };
    const view = manage(initial);
    fireEvent.click(dialog(view).getByRole("button", { name: "Cancel" }));
    expect(
      await dialog(view).findByText(
        reconnect
          ? "Cancelled. The current connection keeps working."
          : "Cancelled. Nothing was connected.",
      ),
    ).toBeTruthy();
    expect(apiState.calls).toEqual([
      {
        route: "cancel",
        connectionId: CONNECTION_ID,
        body: { candidateId: CANDIDATE_ID },
      },
    ]);
    if (reconnect)
      expect(
        dialog(view).getByText(
          "Connected as Ada Lovelace in Analytical Engines",
        ),
      ).toBeTruthy();
  },
);

test("expired confirmation refetches, explains expiry, and offers a fresh sign-in", async () => {
  apiState.confirmResult = {
    data: null,
    error: problem(
      409,
      "MANAGED_CANDIDATE_EXPIRED",
      "This connection request has expired. Connect again.",
    ),
  };
  apiState.listResult = {
    data: [
      buildConnection({
        state: "disconnected",
        reasonCode: "candidate_expired",
        account: null,
        connectedBy: null,
        grantedScopes: [],
        reconnectBy: null,
      }),
    ],
    error: null,
  };
  const view = manage();
  fireEvent.click(dialog(view).getByRole("button", { name: "Confirm" }));
  expect(
    await dialog(view).findByText(
      "This connection request has expired. Connect again.",
    ),
  ).toBeTruthy();
  expect(
    dialog(view).getAllByText(/wasn't confirmed within 10 minutes/).length,
  ).toBeGreaterThan(0);
  expect(dialog(view).queryByRole("button", { name: "Confirm" })).toBeNull();
  expect(apiState.calls.map((call) => call.route)).toEqual(["confirm", "list"]);
  fireEvent.click(
    dialog(view).getByRole("button", { name: "Reconnect notion" }),
  );
  view.navigate();
  expect(dialog(view).getByRole("button", { name: "Connect" })).toBeTruthy();
});

test("read-only viewers see the current identity but cannot review or mutate a candidate", () => {
  const view = manage(
    buildConnection({
      state: "ready_with_pending_reconnect",
      candidate: buildCandidate(),
    }),
    ["secrets:read"],
  );
  expect(
    dialog(view).getByText("Connected as Ada Lovelace in Analytical Engines"),
  ).toBeTruthy();
  expect(
    dialog(view).queryByRole("region", { name: "Confirm Notion connection" }),
  ).toBeNull();
  expect(
    dialog(view).queryByRole("button", {
      name: /Confirm|Reconnect|Disconnect/,
    }),
  ).toBeNull();
  expect(apiState.calls).toEqual([]);
});

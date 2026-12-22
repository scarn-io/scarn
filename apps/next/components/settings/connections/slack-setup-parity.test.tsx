import { afterEach, beforeEach, expect, test } from "bun:test";
import { slack } from "./integration-capability.fixtures";
import {
  cleanup,
  dialog,
  general,
  reset,
  show,
  state,
  waitFor,
  withChannels,
  within,
} from "./integration-parity-test-support";

beforeEach(reset);
afterEach(cleanup);
const open = (integration = slack, permissions?: string[]) =>
  show("slack", { slackIntegrations: [integration] }, permissions);
const done = (view: ReturnType<typeof open>, step: number) =>
  dialog(view).getByTestId(`slack-step-${String(step)}`).dataset["done"];

test("stale list checklist reconciles with live Slack detail inside the dialog", async () => {
  const listed = withChannels([
    { ...general, isMember: null, isPrivate: null, isArchived: null },
  ]);
  state.detail = {
    data: {
      integration: {
        ...listed,
        channels: [{ ...general, isMember: true }],
        setup: {
          installed: true,
          channelsChosen: true,
          botInChannels: true,
          firstMentionAccepted: true,
        },
      },
      handlingAutomations: [],
    },
    error: null,
  };
  const view = open(listed);
  expect(done(view, 3)).toBe("false");
  await waitFor(() => {
    expect(done(view, 3)).toBe("true");
  });
  expect(done(view, 1)).toBe("true");
  expect(done(view, 2)).toBe("true");
  expect(done(view, 5)).toBe("true");
  expect(dialog(view).getByText("@scarn added")).toBeTruthy();
  expect(dialog(view).queryByRole("button", { name: /Sync/ })).toBeNull();
});

test("no handling automation explains setup without a channel-access warning", async () => {
  const view = open();
  const empty = await dialog(view).findByTestId("slack-handling-empty");
  expect(empty.textContent).toContain("slack.mention");
  expect(
    within(empty)
      .getByRole("link", { name: "How to set it up" })
      .getAttribute("href"),
  ).toBe("https://scarn-io.github.io/scarn/how-to/slack/");
  expect(done(view, 4)).toBe("false");
  expect(dialog(view).queryByTestId("slack-handling-warning")).toBeNull();
  expect(dialog(view).getByText("@scarn what does this repo do?")).toBeTruthy();
});

for (const enabledCount of [0, 1, 2]) {
  test(`${String(enabledCount)} enabled handlers determine completion, access warning and overlap`, async () => {
    state.detail = {
      data: {
        integration: slack,
        handlingAutomations: [
          {
            id: "a1",
            key: "helper",
            title: "Answer in Slack",
            enabled: enabledCount > 0,
          },
          { id: "a2", key: "slack", title: null, enabled: enabledCount > 1 },
        ],
      },
      error: null,
    };
    const view = open();
    await dialog(view).findByTestId("slack-handling-automations");
    expect(done(view, 4)).toBe(String(enabledCount > 0));
    expect(dialog(view).queryAllByText("Disabled")).toHaveLength(
      2 - enabledCount,
    );
    expect(
      dialog(view)
        .getByRole("link", { name: "Answer in Slack" })
        .getAttribute("href"),
    ).toBe("/tester/demo/pipelines");
    expect(dialog(view).getByRole("link", { name: "slack" })).toBeTruthy();
    if (enabledCount > 0) {
      expect(
        dialog(view).getByTestId("slack-handling-warning").textContent,
      ).toContain("Anyone in a chosen channel");
    }
    if (enabledCount === 2) {
      expect(
        dialog(view).getByTestId("slack-handling-overlap").textContent,
      ).toContain(
        "the first matching rule (by automation key, then rule order) starts a run",
      );
    } else
      expect(dialog(view).queryByTestId("slack-handling-overlap")).toBeNull();
  });
}

test("secrets and legacy integration write do not grant Slack mutation without settings write", async () => {
  const integration = withChannels();
  state.detail = {
    data: { integration, handlingAutomations: [] },
    error: null,
  };
  const view = open(integration, ["secrets:write", "integrations:write"]);
  await dialog(view).findByTestId("slack-handling-empty");
  expect(dialog(view).getByTestId("slack-step-5")).toBeTruthy();
  expect(
    dialog(view).queryByRole("button", {
      name: /Choose channels|Change channels|Add @scarn|Disconnect|Connect/,
    }),
  ).toBeNull();
  expect(state.calls).toEqual([]);
});

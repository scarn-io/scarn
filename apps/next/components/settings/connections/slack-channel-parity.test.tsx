import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  cleanup,
  dialog,
  fireEvent,
  general,
  reset,
  secret,
  show,
  state,
  waitFor,
  withChannels,
  within,
} from "./integration-parity-test-support";
import { id, slack } from "./integration-capability.fixtures";

beforeEach(reset);
afterEach(cleanup);
const open = (integration = withChannels()) => {
  state.detail = {
    data: { integration, handlingAutomations: [] },
    error: null,
  };
  return show("slack", { slackIntegrations: [integration] });
};

test("public join preserves private channel selection and private channels use invite", async () => {
  const integration = withChannels();
  state.patch = {
    data: {
      integration: {
        ...integration,
        channels: [{ ...general, isMember: true }, secret],
      },
      handlingAutomations: [],
      joins: [{ channelId: general.channelId, joined: true, reason: null }],
    },
    error: null,
  };
  const view = open(integration);
  await dialog(view).findByTestId("slack-handling-empty");
  const step = within(dialog(view).getByTestId("slack-step-3"));
  expect(step.getAllByRole("button", { name: "Add @scarn" })).toHaveLength(1);
  expect(
    step.getByRole("button", { name: "Copy command: /invite @scarn" }),
  ).toBeTruthy();
  fireEvent.click(step.getByRole("button", { name: "Add @scarn" }));
  await step.findByText("@scarn added");
  expect(state.calls).toEqual([
    {
      action: "patch",
      id,
      body: {
        channels: [
          { channelId: general.channelId, join: true },
          { channelId: secret.channelId },
        ],
      },
    },
  ]);
  expect(state.refreshes).toBe(1);
  expect(
    step.getByRole("button", { name: "Copy command: /invite @scarn" }),
  ).toBeTruthy();
});

test("failed join displays Slack reason and replaces retry with invite fallback", async () => {
  const integration = withChannels([general]);
  state.patch = {
    data: {
      integration,
      handlingAutomations: [],
      joins: [
        {
          channelId: general.channelId,
          joined: false,
          reason: "restricted_action",
        },
      ],
    },
    error: null,
  };
  const view = open(integration);
  await dialog(view).findByTestId("slack-handling-empty");
  fireEvent.click(dialog(view).getByRole("button", { name: "Add @scarn" }));
  await dialog(view).findByText(/restricted_action/);
  expect(dialog(view).queryByRole("button", { name: "Add @scarn" })).toBeNull();
  expect(
    dialog(view).getByRole("button", { name: "Copy command: /invite @scarn" }),
  ).toBeTruthy();
  expect(state.calls).toEqual([
    {
      action: "patch",
      id,
      body: { channels: [{ channelId: general.channelId, join: true }] },
    },
  ]);
});

test("mapped-channel conflict names the other project without refreshing", async () => {
  state.patch = {
    data: null,
    error: {
      status: 409,
      value: {
        status: 409,
        code: "SLACK_CHANNEL_ALREADY_MAPPED",
        detail: "Slack channel C0GENERAL is already connected (Billing).",
        meta: {
          channelId: general.channelId,
          project: { id: "p", name: "Billing" },
        },
      },
    },
  };
  const view = open(withChannels([general]));
  await dialog(view).findByTestId("slack-handling-empty");
  fireEvent.click(dialog(view).getByRole("button", { name: "Add @scarn" }));
  await dialog(view).findByText(/#general is already connected to Billing/);
  expect(state.refreshes).toBe(0);
});

for (const join of [true, false]) {
  test(`picker defaults to joining new public channels and permits opt-out (${String(join)})`, async () => {
    state.channels = {
      data: {
        channels: [
          { ...general, mappedElsewhere: false },
          { ...secret, isMember: true, mappedElsewhere: false },
        ],
      },
      error: null,
    };
    const view = open(slack);
    await dialog(view).findByTestId("slack-handling-empty");
    fireEvent.click(
      dialog(view).getByRole("button", { name: "Choose channels" }),
    );
    const picker = within(
      dialog(view).getByRole("region", { name: "Choose Slack channels" }),
    );
    fireEvent.click(await picker.findByRole("checkbox", { name: "#general" }));
    const joinOption = picker.getByRole<HTMLInputElement>("checkbox", {
      name: "Add @scarn to #general now",
    });
    expect(joinOption.checked).toBe(true);
    if (!join) fireEvent.click(joinOption);
    fireEvent.click(picker.getByRole("button", { name: "Save channels" }));
    await waitFor(() => {
      expect(state.refreshes).toBe(1);
    });
    expect(state.calls).toEqual([
      {
        action: "patch",
        id,
        body: {
          channels: [
            join
              ? { channelId: general.channelId, join: true }
              : { channelId: general.channelId },
          ],
        },
      },
    ]);
    expect(
      dialog(view).queryByRole("region", { name: "Choose Slack channels" }),
    ).toBeNull();
    expect(view.getAllByRole("dialog")).toHaveLength(1);
  });
}

test("settings write can manage Slack without secrets write", async () => {
  const integration = withChannels([general]);
  state.detail = {
    data: { integration, handlingAutomations: [] },
    error: null,
  };
  const view = show("slack", { slackIntegrations: [integration] }, [
    "settings:write",
  ]);
  await dialog(view).findByTestId("slack-handling-empty");
  fireEvent.click(dialog(view).getByRole("button", { name: "Add @scarn" }));
  await waitFor(() => {
    expect(state.calls).toHaveLength(1);
  });
  expect(state.calls[0]?.action).toBe("patch");
});

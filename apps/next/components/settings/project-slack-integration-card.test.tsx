import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { SlackProjectIntegrationContract } from "@scarn/core/integrations/project-integration/contracts/project-integration-contracts";
import type { SlackMentionAutomationContract } from "@scarn/core/integrations/project-integration/contracts/slack-integration-contracts";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { installDom } from "@/tests/support/install-dom";

installDom();
Object.assign(globalThis, {
  requestAnimationFrame: (cb: FrameRequestCallback) =>
    setTimeout(() => {
      cb(Date.now());
    }, 0),
  cancelAnimationFrame: (id: number) => {
    clearTimeout(id);
  },
});

type ApiResult = { data: unknown; error: unknown };

const PROJECT_ID = "01966a2c-9494-7db5-aa46-0f8f5cbbe000";
const INTEGRATION_ID = "01966a2c-9494-7db5-aa46-0f8f5cbbec01";

const apiState = {
  detail: { data: null, error: null } as ApiResult,
};

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => {
        const integrations = () => ({
          slack: { get: () => Promise.resolve(apiState.detail) },
        });
        return {
          integrations,
          environments: { get: () => Promise.resolve({ data: [] }) },
          "concurrency-groups": { get: () => Promise.resolve({ data: [] }) },
        };
      },
    },
  }),
}));

const { cleanup, render, waitFor, within } =
  await import("@testing-library/react");
const { SlackIntegrationDetails } =
  await import("./project-slack-integration-card");
const { ProjectRouteProvider } =
  await import("@/components/project-route-context");

const slackIntegration = (
  overrides: Partial<SlackProjectIntegrationContract> = {},
): SlackProjectIntegrationContract => ({
  id: parseUuidV7(INTEGRATION_ID),
  projectId: parseUuidV7(PROJECT_ID),
  kind: "slack",
  category: "chat",
  status: "active",
  lastError: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  teamId: "T0ACME",
  teamName: "Acme",
  setup: {
    installed: true,
    firstMentionAccepted: null,
  },
  ...overrides,
});

const detailOf = (
  integration: SlackProjectIntegrationContract,
  handlingAutomations: SlackMentionAutomationContract[] = [],
) => ({
  data: { integration, handlingAutomations },
  error: null,
});

const renderCard = (integration: SlackProjectIntegrationContract) =>
  render(
    <ProjectRouteProvider
      username="tester"
      projectSlug="demo"
      projectId={PROJECT_ID}
      isMember
      permissions={["integrations:read", "integrations:write"]}
    >
      <SlackIntegrationDetails
        projectId={PROJECT_ID}
        initialIntegration={integration}
      />
    </ProjectRouteProvider>,
  );

const stepDone = (view: ReturnType<typeof renderCard>, index: number) =>
  view.getByTestId(`slack-step-${String(index)}`).dataset["done"];

describe("SlackIntegrationDetails", () => {
  beforeEach(() => {
    apiState.detail = { data: null, error: null };
  });

  afterEach(() => {
    cleanup();
  });

  test("a fresh install shows the linked workspace with only the link step done", () => {
    const integration = slackIntegration();
    apiState.detail = detailOf(integration);
    const view = renderCard(integration);

    expect(view.getByText("Slack — Acme")).toBeTruthy();
    expect(stepDone(view, 1)).toBe("true");
    expect(stepDone(view, 2)).toBe("false");
    expect(stepDone(view, 3)).toBe("false");
    expect(stepDone(view, 4)).toBe("false");
    expect(
      within(view.getByTestId("slack-step-2")).getByRole("button", {
        name: "Copy command: /invite @scarn",
      }),
    ).toBeTruthy();
    expect(view.getByText("@scarn what does this repo do?")).toBeTruthy();
    expect(view.queryByRole("button", { name: /Sync/ })).toBeNull();
    expect(view.queryByRole("button", { name: /channels/i })).toBeNull();
  });

  test("the checklist follows the live detail route, not the list", async () => {
    const listed = slackIntegration();
    apiState.detail = detailOf(
      slackIntegration({
        setup: { installed: true, firstMentionAccepted: true },
      }),
    );
    const view = renderCard(listed);

    expect(stepDone(view, 4)).toBe("false");
    await waitFor(() => {
      expect(stepDone(view, 4)).toBe("true");
    });
    expect(stepDone(view, 2)).toBe("true");
  });

  test("step 3 says to filter channels by ID in the rule's when", () => {
    const integration = slackIntegration();
    apiState.detail = detailOf(integration);
    const view = renderCard(integration);

    const step = view.getByTestId("slack-step-3");
    expect(step.textContent).toContain("integrations.slack.mention");
    expect(step.textContent).toContain("event.slack.channelId");
  });

  test("with no handling automation, step 3 explains how to add one", async () => {
    const integration = slackIntegration();
    apiState.detail = detailOf(integration);
    const view = renderCard(integration);

    const empty = await waitFor(() => view.getByTestId("slack-handling-empty"));
    expect(empty.textContent).toContain("integrations.slack.mention");
    expect(
      within(empty)
        .getByRole("link", { name: "How to set it up" })
        .getAttribute("href"),
    ).toBe("https://scarn-io.github.io/scarn/how-to/slack/");
    expect(stepDone(view, 3)).toBe("false");
    expect(view.queryByTestId("slack-handling-warning")).toBeNull();
  });

  test("one enabled automation completes step 3 and is listed with the warning", async () => {
    const integration = slackIntegration();
    apiState.detail = detailOf(integration, [
      { id: "a1", key: "slack", title: "Answer in Slack", enabled: true },
    ]);
    const view = renderCard(integration);

    await waitFor(() => {
      expect(stepDone(view, 3)).toBe("true");
    });
    const list = view.getByTestId("slack-handling-automations");
    expect(
      within(list)
        .getByRole("link", { name: "Answer in Slack" })
        .getAttribute("href"),
    ).toBe("/tester/demo/pipelines");
    expect(view.getByTestId("slack-handling-warning").textContent).toContain(
      "Anyone who can mention @scarn in the workspace",
    );
  });

  test("two enabled automations are both listed, with no first-match note", async () => {
    const integration = slackIntegration();
    apiState.detail = detailOf(integration, [
      { id: "a1", key: "helper", title: null, enabled: true },
      { id: "a2", key: "slack", title: null, enabled: true },
    ]);
    const view = renderCard(integration);

    await waitFor(() => {
      expect(view.getByRole("link", { name: "helper" })).toBeTruthy();
    });
    expect(view.getByRole("link", { name: "slack" })).toBeTruthy();
    expect(view.queryByText(/first matching rule/)).toBeNull();
  });

  test("a disabled automation is badged and doesn't complete step 3", async () => {
    const integration = slackIntegration();
    apiState.detail = detailOf(integration, [
      { id: "a1", key: "helper", title: null, enabled: false },
      { id: "a2", key: "slack", title: null, enabled: false },
    ]);
    const view = renderCard(integration);

    await waitFor(() => {
      expect(view.getAllByText("Disabled").length).toBe(2);
    });
    expect(stepDone(view, 3)).toBe("false");
  });
});

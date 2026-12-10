import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { ProjectChatDefaults } from "@scarn/core/conversations/chat-config/contracts/chat-defaults-contracts";
import type { SlackProjectIntegrationContract } from "@scarn/core/integrations/project-integration/contracts/project-integration-contracts";
import type { UpdateSlackIntegrationBody } from "@scarn/core/integrations/project-integration/contracts/slack-integration-contracts";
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
  patchResults: [] as ApiResult[],
  patchCalls: [] as UpdateSlackIntegrationBody[],
  channels: { data: null, error: null } as ApiResult,
};

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => {
        const integrations = () => ({
          slack: {
            get: () => Promise.resolve(apiState.detail),
            patch: (body: UpdateSlackIntegrationBody) => {
              apiState.patchCalls.push(body);
              return Promise.resolve(
                apiState.patchResults.shift() ?? { data: null, error: null },
              );
            },
          },
        });
        integrations.slack = {
          channels: { get: () => Promise.resolve(apiState.channels) },
        };
        return {
          integrations,
          environments: { get: () => Promise.resolve({ data: [] }) },
          "concurrency-groups": { get: () => Promise.resolve({ data: [] }) },
        };
      },
    },
  }),
}));

const { cleanup, fireEvent, render, waitFor, within } =
  await import("@testing-library/react");
const { ProjectSlackIntegrationCard } =
  await import("./project-slack-integration-card");
const { ProjectRouteProvider } =
  await import("@/components/project-route-context");

const PROJECT_CONFIG: ProjectChatDefaults["effective"] = {
  instructions: "Answer like a project maintainer.",
  environment: null,
  git: { baseBranch: "develop", gitCredentials: "auto" },
  concurrency: null,
  timeoutSeconds: 900,
  features: { workItems: [] },
};

const GIT_WARNING =
  "Anyone in the mapped channels can ask the agent to push branches to this repo. Protect your base branch.";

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
  channels: [],
  settings: { git: { baseBranch: null, gitCredentials: "none" } },
  setup: {
    installed: true,
    channelsChosen: false,
    botInChannels: null,
    firstMentionAccepted: null,
  },
  ...overrides,
});

const general = {
  channelId: "C0GENERAL",
  name: "general",
  isMember: false,
  isPrivate: false,
  isArchived: false,
};
const secret = {
  channelId: "C0SECRET",
  name: "secret",
  isMember: false,
  isPrivate: true,
  isArchived: false,
};

const detailOf = (integration: SlackProjectIntegrationContract) => ({
  data: { integration, effective: PROJECT_CONFIG },
  error: null,
});

const renderCard = (
  integration: SlackProjectIntegrationContract,
  permissions: string[] = ["integrations:read", "integrations:write"],
) =>
  render(
    <ProjectRouteProvider
      username="tester"
      projectSlug="demo"
      projectId={PROJECT_ID}
      isMember
      permissions={permissions}
    >
      <ProjectSlackIntegrationCard
        projectId={PROJECT_ID}
        initialIntegration={integration}
        projectChatConfig={PROJECT_CONFIG}
        disabled={false}
        onRemove={() => {}}
      />
    </ProjectRouteProvider>,
  );

const stepDone = (view: ReturnType<typeof renderCard>, index: number) =>
  view.getByTestId(`slack-step-${String(index)}`).dataset["done"];

const field = (element: HTMLElement) => element as HTMLInputElement;

describe("ProjectSlackIntegrationCard", () => {
  beforeEach(() => {
    apiState.detail = { data: null, error: null };
    apiState.patchResults = [];
    apiState.patchCalls.length = 0;
    apiState.channels = { data: null, error: null };
  });

  afterEach(() => {
    cleanup();
  });

  test("a fresh install has only Add to Slack done", () => {
    const integration = slackIntegration();
    apiState.detail = detailOf(integration);
    const view = renderCard(integration);

    expect(stepDone(view, 1)).toBe("true");
    expect(stepDone(view, 2)).toBe("false");
    expect(stepDone(view, 3)).toBe("false");
    expect(stepDone(view, 4)).toBe("false");
    expect(view.getByText("@scarn what does this repo do?")).toBeTruthy();
    expect(view.queryByRole("button", { name: /Sync/ })).toBeNull();
  });

  test("the checklist follows the live detail route, not the list", async () => {
    const listed = slackIntegration({
      channels: [
        { ...general, isMember: null, isPrivate: null, isArchived: null },
      ],
      setup: {
        installed: true,
        channelsChosen: true,
        botInChannels: null,
        firstMentionAccepted: null,
      },
    });
    apiState.detail = detailOf(
      slackIntegration({
        channels: [{ ...general, isMember: true }],
        setup: {
          installed: true,
          channelsChosen: true,
          botInChannels: true,
          firstMentionAccepted: true,
        },
      }),
    );
    const view = renderCard(listed);

    expect(stepDone(view, 3)).toBe("false");
    await waitFor(() => {
      expect(stepDone(view, 3)).toBe("true");
    });
    expect(stepDone(view, 2)).toBe("true");
    expect(stepDone(view, 4)).toBe("true");
    expect(view.getByText("@scarn added")).toBeTruthy();
  });

  test("a public channel gets Add @scarn, a private one /invite @scarn", async () => {
    const integration = slackIntegration({
      channels: [general, secret],
      setup: {
        installed: true,
        channelsChosen: true,
        botInChannels: false,
        firstMentionAccepted: null,
      },
    });
    apiState.detail = detailOf(integration);
    const view = renderCard(integration);
    const step = within(view.getByTestId("slack-step-3"));

    expect(step.getAllByRole("button", { name: "Add @scarn" })).toHaveLength(1);
    expect(
      step.getByRole("button", { name: "Copy command: /invite @scarn" }),
    ).toBeTruthy();

    apiState.patchResults = [
      {
        data: {
          integration: slackIntegration({
            channels: [{ ...general, isMember: true }, secret],
            setup: integration.setup,
          }),
          effective: PROJECT_CONFIG,
          joins: [{ channelId: "C0GENERAL", joined: true, reason: null }],
        },
        error: null,
      },
    ];
    fireEvent.click(step.getByRole("button", { name: "Add @scarn" }));

    await waitFor(() => {
      expect(step.getByText("@scarn added")).toBeTruthy();
    });
    expect(apiState.patchCalls).toEqual([
      {
        channels: [
          { channelId: "C0GENERAL", join: true },
          { channelId: "C0SECRET" },
        ],
      },
    ]);
  });

  test("a failed join shows Slack's reason and falls back to /invite", async () => {
    const integration = slackIntegration({
      channels: [general],
      setup: {
        installed: true,
        channelsChosen: true,
        botInChannels: false,
        firstMentionAccepted: null,
      },
    });
    apiState.detail = detailOf(integration);
    apiState.patchResults = [
      {
        data: {
          integration,
          effective: PROJECT_CONFIG,
          joins: [
            {
              channelId: "C0GENERAL",
              joined: false,
              reason: "restricted_action",
            },
          ],
        },
        error: null,
      },
    ];
    const view = renderCard(integration);

    fireEvent.click(view.getByRole("button", { name: "Add @scarn" }));

    await waitFor(() => {
      expect(view.getByText(/restricted_action/)).toBeTruthy();
    });
    expect(view.queryByRole("button", { name: "Add @scarn" })).toBeNull();
    expect(
      view.getByRole("button", { name: "Copy command: /invite @scarn" }),
    ).toBeTruthy();
  });

  test("a channel mapped to another project names it", async () => {
    const integration = slackIntegration({
      channels: [general],
      setup: {
        installed: true,
        channelsChosen: true,
        botInChannels: false,
        firstMentionAccepted: null,
      },
    });
    apiState.detail = detailOf(integration);
    apiState.patchResults = [
      {
        data: null,
        error: {
          status: 409,
          value: {
            status: 409,
            code: "SLACK_CHANNEL_ALREADY_MAPPED",
            detail: "Slack channel C0GENERAL is already connected (Billing).",
            meta: {
              channelId: "C0GENERAL",
              project: { id: "p", name: "Billing" },
            },
          },
        },
      },
    ];
    const view = renderCard(integration);

    fireEvent.click(view.getByRole("button", { name: "Add @scarn" }));

    await waitFor(() => {
      expect(
        view.getByText(/#general is already connected to Billing/),
      ).toBeTruthy();
    });
  });

  test("choosing a public channel in the picker offers to add @scarn at once", async () => {
    const integration = slackIntegration();
    apiState.detail = detailOf(integration);
    apiState.channels = {
      data: {
        teamId: "T0ACME",
        channels: [
          { ...general, mappedElsewhere: false },
          { ...secret, isMember: true, mappedElsewhere: false },
        ],
      },
      error: null,
    };
    apiState.patchResults = [
      {
        data: {
          integration: slackIntegration({
            channels: [{ ...general, isMember: true }],
          }),
          effective: PROJECT_CONFIG,
          joins: [{ channelId: "C0GENERAL", joined: true, reason: null }],
        },
        error: null,
      },
    ];
    const view = renderCard(integration);

    fireEvent.click(view.getByRole("button", { name: "Choose channels" }));
    const dialog = within(await view.findByRole("dialog"));
    fireEvent.click(await dialog.findByRole("checkbox", { name: "#general" }));
    expect(
      field(
        dialog.getByRole("checkbox", { name: "Add @scarn to #general now" }),
      ).checked,
    ).toBe(true);
    fireEvent.click(dialog.getByRole("button", { name: "Save channels" }));

    await waitFor(() => {
      expect(apiState.patchCalls).toEqual([
        { channels: [{ channelId: "C0GENERAL", join: true }] },
      ]);
    });
  });

  test("Use project default shows the project's value; git starts on its own read-only value", () => {
    const integration = slackIntegration();
    apiState.detail = detailOf(integration);
    const view = renderCard(integration);

    expect(
      field(view.getByRole("switch", { name: "Prompt: use project default" }))
        .checked,
    ).toBe(true);
    expect(field(view.getByLabelText("Instructions")).value).toBe(
      "Answer like a project maintainer.",
    );
    expect(field(view.getByLabelText("Instructions")).disabled).toBe(true);
    expect(field(view.getByLabelText("Timeout (seconds)")).value).toBe("900");

    expect(
      field(view.getByRole("switch", { name: "Git: use project default" }))
        .checked,
    ).toBe(false);
    expect(
      field(view.getByRole("switch", { name: "Agent can push" })).checked,
    ).toBe(false);
    expect(view.queryByText(GIT_WARNING)).toBeNull();
    expect(view.getByText(/apply to new threads only/)).toBeTruthy();
  });

  test("turning on git credentials shows decision 23's warning", () => {
    const integration = slackIntegration();
    apiState.detail = detailOf(integration);
    const view = renderCard(integration);

    fireEvent.click(view.getByRole("switch", { name: "Agent can push" }));

    expect(view.getByText(GIT_WARNING)).toBeTruthy();
  });

  test("saves only the fields with their own value", async () => {
    const integration = slackIntegration();
    apiState.detail = detailOf(integration);
    apiState.patchResults = [{ data: detailOf(integration).data, error: null }];
    const view = renderCard(integration);

    fireEvent.click(
      view.getByRole("switch", { name: "Timeout: use project default" }),
    );
    fireEvent.change(view.getByLabelText("Timeout (seconds)"), {
      target: { value: "120" },
    });
    fireEvent.click(view.getByRole("button", { name: "Save Slack settings" }));

    await waitFor(() => {
      expect(apiState.patchCalls).toEqual([
        {
          settings: {
            git: { baseBranch: null, gitCredentials: "none" },
            timeoutSeconds: 120,
          },
        },
      ]);
    });
  });
});

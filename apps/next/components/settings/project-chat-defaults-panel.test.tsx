import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type {
  ProjectChatDefaults,
  UpdateProjectChatDefaultsBody,
} from "@scarn/core/conversations/chat-config/contracts/chat-defaults-contracts";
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
type PatchBody = UpdateProjectChatDefaultsBody;

const PROJECT_ID = "01966a2c-9494-7db5-aa46-0f8f5cbbe000";

const apiState = {
  patchResult: { data: null, error: null } as ApiResult,
  patchCalls: [] as PatchBody[],
  environments: [] as { name: string; description: string | null }[],
  groups: [] as { name: string; per: string; max: number; waiting: number }[],
};

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        "chat-defaults": {
          patch: (body: PatchBody) => {
            apiState.patchCalls.push(body);
            return Promise.resolve(apiState.patchResult);
          },
        },
        environments: {
          get: () => Promise.resolve({ data: apiState.environments }),
        },
        "concurrency-groups": {
          get: () => Promise.resolve({ data: apiState.groups }),
        },
      }),
    },
  }),
}));

const { cleanup, fireEvent, render, waitFor } =
  await import("@testing-library/react");
const { ProjectChatDefaultsPanel } =
  await import("./project-chat-defaults-panel");
const { ProjectRouteProvider } =
  await import("@/components/project-route-context");

const BUILT_IN: ProjectChatDefaults["effective"] = {
  instructions: null,
  environment: null,
  git: { baseBranch: null, gitCredentials: "none" },
  concurrency: null,
  timeoutSeconds: null,
  features: { workItems: [], designer: false },
};

const defaults = (
  effective: Partial<ProjectChatDefaults["effective"]> = {},
): ProjectChatDefaults => ({
  chatDefaults: null,
  effective: { ...BUILT_IN, ...effective },
  inheritedBy: [{ kind: "web" }],
});

const ADMIN = ["settings:read", "settings:write"];

const renderPanel = (
  chatDefaults: ProjectChatDefaults,
  permissions: string[] = ADMIN,
) =>
  render(
    <ProjectRouteProvider
      username="tester"
      projectSlug="demo"
      projectId={PROJECT_ID}
      isMember
      permissions={permissions}
    >
      <ProjectChatDefaultsPanel
        projectId={PROJECT_ID}
        initialChatDefaults={chatDefaults}
      />
    </ProjectRouteProvider>,
  );

const field = (element: HTMLElement) => element as HTMLInputElement;

const WARNING =
  "Agents in chats can push branches to this repo using the worker's git credentials. Protect your base branch.";

const BUILT_IN_LAYER: PatchBody["chatDefaults"] = {
  instructions: null,
  environment: null,
  git: { baseBranch: null, gitCredentials: "none" },
  concurrency: null,
  timeoutSeconds: null,
  features: { workItems: [] },
};

describe("ProjectChatDefaultsPanel", () => {
  beforeEach(() => {
    apiState.patchResult = { data: defaults(), error: null };
    apiState.patchCalls.length = 0;
    apiState.environments = [];
    apiState.groups = [];
  });

  afterEach(() => {
    cleanup();
  });

  test("shows which chats inherit the defaults and that changes apply to new conversations only", () => {
    const view = renderPanel(defaults());

    expect(view.getByText(/Used by chats started on the web/)).toBeTruthy();
    expect(
      view.getByText(/Changes apply to new conversations only/),
    ).toBeTruthy();
  });

  test("renders the effective values", () => {
    const view = renderPanel(
      defaults({
        instructions: "Be terse.",
        git: { baseBranch: "develop", gitCredentials: "auto" },
        concurrency: { limit: { max: 2, waiting: 5 }, group: null },
        timeoutSeconds: 600,
        features: {
          workItems: [
            { resource: "workItem", action: "read", scope: "project" },
          ],
          designer: false,
        },
      }),
    );

    expect(
      field(
        view.getByRole("checkbox", {
          name: "Use Scarn's built-in prompt",
        }),
      ).checked,
    ).toBe(false);
    expect(field(view.getByLabelText("Instructions")).value).toBe("Be terse.");
    expect(field(view.getByLabelText("Base branch")).value).toBe("develop");
    expect(view.getByText(WARNING)).toBeTruthy();
    expect(field(view.getByLabelText("Max running")).value).toBe("2");
    expect(field(view.getByLabelText("Max waiting")).value).toBe("5");
    expect(field(view.getByLabelText("Timeout (seconds)")).value).toBe("600");
    expect(
      field(
        view.getByRole("checkbox", {
          name: "Read the project's work items",
        }),
      ).checked,
    ).toBe(true);
  });

  test("is read-only without settings:write", () => {
    const view = renderPanel(defaults(), ["settings:read"]);

    expect(view.getByText(/Only project admins can/)).toBeTruthy();
    expect(
      view.queryByRole("button", { name: "Save chat defaults" }),
    ).toBeNull();
    expect(
      field(
        view.getByRole("checkbox", {
          name: "Use Scarn's built-in prompt",
        }),
      ).disabled,
    ).toBe(true);
    expect(field(view.getByLabelText("Base branch")).disabled).toBe(true);
  });

  test("turning on Agent can push shows the warning", () => {
    const view = renderPanel(defaults());

    expect(view.queryByText(WARNING)).toBeNull();
    fireEvent.click(view.getByRole("switch", { name: "Agent can push" }));
    expect(view.getByText(WARNING)).toBeTruthy();
  });

  test("saves built-in values with instructions and concurrency null", async () => {
    const view = renderPanel(
      defaults({
        instructions: "Be terse.",
        concurrency: { limit: { max: 2, waiting: 0 }, group: null },
      }),
    );

    fireEvent.click(
      view.getByRole("checkbox", { name: "Use Scarn's built-in prompt" }),
    );
    fireEvent.click(
      view.getByRole("switch", { name: "Limit how many chats run at once" }),
    );
    fireEvent.click(view.getByRole("button", { name: "Save chat defaults" }));

    await waitFor(() => {
      expect(view.getByText("Saved the chat defaults.")).toBeTruthy();
    });
    expect(apiState.patchCalls).toEqual([{ chatDefaults: BUILT_IN_LAYER }]);
  });

  test("saves every edited field", async () => {
    const view = renderPanel(defaults());

    fireEvent.click(
      view.getByRole("checkbox", { name: "Use Scarn's built-in prompt" }),
    );
    fireEvent.change(view.getByLabelText("Instructions"), {
      target: { value: " Review code. " },
    });
    fireEvent.change(view.getByLabelText("Base branch"), {
      target: { value: "develop" },
    });
    fireEvent.click(view.getByRole("switch", { name: "Agent can push" }));
    fireEvent.click(
      view.getByRole("switch", { name: "Limit how many chats run at once" }),
    );
    fireEvent.change(view.getByLabelText("Max running"), {
      target: { value: "3" },
    });
    fireEvent.change(view.getByLabelText("Timeout (seconds)"), {
      target: { value: "900" },
    });
    fireEvent.click(
      view.getByRole("checkbox", { name: "Read the project's work items" }),
    );
    fireEvent.click(view.getByRole("checkbox", { name: "Create work items" }));
    fireEvent.change(view.getByLabelText("Labels"), {
      target: { value: "bug, from-chat, bug" },
    });
    fireEvent.click(view.getByRole("button", { name: "Save chat defaults" }));

    await waitFor(() => {
      expect(apiState.patchCalls).toHaveLength(1);
    });
    expect(apiState.patchCalls[0]).toEqual({
      chatDefaults: {
        instructions: "Review code.",
        environment: null,
        git: { baseBranch: "develop", gitCredentials: "auto" },
        concurrency: { limit: { max: 3, waiting: 0 }, group: null },
        timeoutSeconds: 900,
        features: {
          workItems: [
            { resource: "workItem", action: "read", scope: "project" },
            {
              resource: "workItem",
              action: "create",
              scope: "project",
              labels: ["bug", "from-chat"],
            },
          ],
        },
      },
    });
  });

  test("refuses to save a create grant without labels", () => {
    const view = renderPanel(defaults());

    fireEvent.click(view.getByRole("checkbox", { name: "Create work items" }));
    fireEvent.click(view.getByRole("button", { name: "Save chat defaults" }));

    expect(view.getByText(/Name at least one label/)).toBeTruthy();
    expect(apiState.patchCalls).toHaveLength(0);
  });

  test("shows the API's message when saving fails", async () => {
    apiState.patchResult = {
      data: null,
      error: {
        status: 422,
        value: {
          status: 422,
          code: "CHAT_CONFIG_ENVIRONMENT_NOT_FOUND",
          detail: "No environment named staging.",
        },
      },
    };
    const view = renderPanel(defaults());

    fireEvent.click(view.getByRole("button", { name: "Save chat defaults" }));

    await waitFor(() => {
      expect(view.getByText("No environment named staging.")).toBeTruthy();
    });
  });
});

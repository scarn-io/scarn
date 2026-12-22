import { mock } from "bun:test";
import { installDom } from "@/tests/support/install-dom";
import type { IntegrationCredentialChoice } from "@scarn/core/secrets/secret/contracts/secret-contracts";
import type { UpdateSlackIntegrationBody } from "@scarn/core/integrations/project-integration/contracts/slack-integration-contracts";
import type { ProjectConnectionsProps } from "./project-connections";
import type { SlackProjectIntegrationContract } from "@scarn/api/frontend-contracts";
import { slack, projectId } from "./integration-capability.fixtures";

installDom();
type Result = { data: unknown; error: unknown };
export const state = {
  calls: [] as { action: string; id: string; body?: unknown }[],
  refreshes: 0,
  search: "",
  detail: { data: null, error: null } as Result,
  patch: { data: null, error: null } as Result,
  channels: { data: null, error: null } as Result,
};
void mock.module("next/navigation", () => ({
  usePathname: () => "/tester/demo/settings/connections",
  useSearchParams: () => new URLSearchParams(state.search),
  useRouter: () => ({
    refresh: () => {
      state.refreshes++;
    },
    push: (href: string) => {
      state.search = href.split("?")[1] ?? "";
    },
    replace: (href: string) => {
      state.search = href.split("?")[1] ?? "";
    },
  }),
}));
void mock.module("./shallow-url", () => ({
  shallowPush: (href: string) => {
    state.search = href.split("?")[1] ?? "";
  },
  shallowReplace: (href: string) => {
    state.search = href.split("?")[1] ?? "";
  },
}));
void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => {
        const integrations = ({
          integrationId: id,
        }: {
          integrationId: string;
        }) => ({
          sync: {
            post: (body?: IntegrationCredentialChoice) => {
              state.calls.push({ action: "sync", id, body });
              return Promise.resolve({
                data: { totalUpserted: 2 },
                error: null,
              });
            },
          },
          slack: {
            get: () => Promise.resolve(state.detail),
            patch: (body: UpdateSlackIntegrationBody) => {
              state.calls.push({ action: "patch", id, body });
              return Promise.resolve(state.patch);
            },
          },
        });
        integrations.slack = {
          channels: { get: () => Promise.resolve(state.channels) },
        };
        return { integrations };
      },
    },
  }),
}));
void mock.module(
  "@/components/integrations/integration-credential-dialog",
  () => ({
    IntegrationCredentialDialog: (props: {
      platform: string;
      onConfirm: (choice: IntegrationCredentialChoice) => void;
      onClose: () => void;
    }) => (
      <section aria-label={`${props.platform} credentials`}>
        <button
          onClick={() => {
            props.onConfirm(
              props.platform === "jira"
                ? { email: "jira-user@acme.test", apiKey: "test-jira-api-key" }
                : { token: "test-github-token" },
            );
          }}
        >
          Use pasted credential
        </button>
        <button onClick={props.onClose}>Cancel credentials</button>
      </section>
    ),
  }),
);
export const { cleanup, fireEvent, render, waitFor, within } =
  await import("@testing-library/react");
const { ProjectRouteProvider } =
  await import("@/components/project-route-context");
const { ProjectConnections } = await import("./project-connections");
export const ADMIN = ["settings:write", "secrets:read", "secrets:write"];
export function reset() {
  state.calls.length = 0;
  state.refreshes = 0;
  state.detail = {
    data: { integration: slack, handlingAutomations: [] },
    error: null,
  };
  state.patch = {
    data: { integration: slack, handlingAutomations: [], joins: [] },
    error: null,
  };
  state.channels = { data: { channels: [] }, error: null };
}
export function show(
  service: string,
  overrides: Partial<ProjectConnectionsProps>,
  permissions = ADMIN,
) {
  state.search = `service=${service === "jira" ? "atlassian" : service}`;
  return render(
    <ProjectRouteProvider
      username="tester"
      projectSlug="demo"
      projectId={projectId}
      isMember
      permissions={permissions}
    >
      <ProjectConnections
        projectId={projectId}
        projectGitUrl=""
        integrations={[]}
        slackIntegrations={[]}
        mcpConnections={[]}
        connectors={[]}
        automations={[]}
        stepGrants={new Map()}
        presets={[]}
        githubAppConfigured={false}
        slackConfigured={false}
        {...overrides}
      />
    </ProjectRouteProvider>,
  );
}
export const dialog = (view: ReturnType<typeof show>) =>
  within(view.getByRole("dialog"));
export const general = {
  channelId: "C0GENERAL",
  name: "general",
  isMember: false,
  isPrivate: false,
  isArchived: false,
};
export const secret = {
  ...general,
  channelId: "C0SECRET",
  name: "secret",
  isPrivate: true,
};
export const withChannels = (
  channels: SlackProjectIntegrationContract["channels"] = [general, secret],
): SlackProjectIntegrationContract => ({
  ...slack,
  channels,
  setup: {
    installed: true,
    channelsChosen: true,
    botInChannels: false,
    firstMentionAccepted: null,
  },
});

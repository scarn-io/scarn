import { mock } from "bun:test";
import {
  navigationState,
  PROJECT_ID,
  refreshes,
  render,
  replaces,
} from "../project-mcp-connections-panel-test-support";
import type { ProjectConnectionsProps } from "./project-connections";

void mock.module("next/navigation", () => ({
  usePathname: () => "/tester/demo/settings/connections",
  useSearchParams: () => new URLSearchParams(navigationState.search),
  useRouter: () => ({
    push: (href: string) => {
      navigationState.search = href.split("?")[1] ?? "";
    },
    replace: (href: string) => {
      replaces.push(href);
      navigationState.search = href.split("?")[1] ?? "";
    },
    refresh: () => {
      refreshes.push(Date.now());
    },
  }),
}));
void mock.module("./shallow-url", () => ({
  shallowPush: (href: string) => {
    navigationState.search = href.split("?")[1] ?? "";
  },
  shallowReplace: (href: string) => {
    replaces.push(href);
    navigationState.search = href.split("?")[1] ?? "";
  },
}));

const { ProjectRouteProvider } =
  await import("@/components/project-route-context");
const { ProjectConnections } = await import("./project-connections");

export const ADMIN = ["secrets:read", "secrets:write", "settings:write"];
export const secret = (name: string) => ({
  id: "0198f2c4-0000-7000-8000-0000000000bb",
  name,
  lastFour: "ab12",
});

export function renderConnections(
  query: string,
  overrides: Partial<ProjectConnectionsProps> = {},
  permissions = ADMIN,
) {
  navigationState.search = query;
  let props: ProjectConnectionsProps = {
    projectId: PROJECT_ID,
    projectGitUrl: "",
    integrations: [],
    slackIntegrations: [],
    mcpConnections: [],
    connectors: [],
    automations: [],
    stepGrants: new Map(),
    presets: [],
    githubAppConfigured: false,
    slackConfigured: false,
    ...overrides,
  };
  const content = () => (
    <ProjectRouteProvider
      username="tester"
      projectSlug="demo"
      projectId={PROJECT_ID}
      isMember
      permissions={permissions}
    >
      <ProjectConnections {...props} />
    </ProjectRouteProvider>
  );
  const view = render(content());
  return {
    ...view,
    navigate: (updates: Partial<ProjectConnectionsProps> = {}) => {
      props = { ...props, ...updates };
      view.rerender(content());
    },
  };
}

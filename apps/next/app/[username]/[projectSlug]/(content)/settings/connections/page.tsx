import { getGitHubAppConfig, isSlackConfigured } from "@scarn/identity";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { ProjectConnections } from "@/components/settings/connections/project-connections";
import {
  stepConnectorUsage,
  stepGrantsByKey,
} from "@/components/automation-graph/step-grants";
import {
  loadSettingsProject,
  SettingsPage,
  type SettingsPageProps,
} from "../_lib/settings-page";

export default async function ProjectConnectionsSettingsPage({
  params,
}: SettingsPageProps) {
  const { project, requestHeaders, scarnApiClient } = await loadSettingsProject(
    await params,
  );
  const projectId = project.id;
  const [
    integrationsResponse,
    mcpConnectionsResponse,
    mcpPresetsResponse,
    connectorsResponse,
    automationsResponse,
    stepDefinitionsResponse,
  ] = await Promise.all([
    scarnApiClient.api
      .projects({ projectId })
      .integrations.get({ headers: requestHeaders }),
    scarnApiClient.api
      .projects({ projectId })
      ["mcp-connections"].get({ headers: requestHeaders }),
    scarnApiClient.api
      .projects({ projectId })
      ["mcp-connection-presets"].get({ headers: requestHeaders }),
    scarnApiClient.api
      .projects({ projectId })
      .connectors.get({ headers: requestHeaders }),
    scarnApiClient.api
      .projects({ projectId })
      .automations.get({ headers: requestHeaders }),
    scarnApiClient.api["step-definitions"].get({
      query: { projectId: parseUuidV7(projectId) },
      headers: requestHeaders,
    }),
  ]);
  const integrations = Array.isArray(integrationsResponse.data)
    ? integrationsResponse.data
    : [];
  const stepDefinitions = Array.isArray(stepDefinitionsResponse.data)
    ? stepDefinitionsResponse.data
    : [];
  return (
    <SettingsPage
      title="Connections"
      description="Issue trackers, Slack and MCP servers this project uses."
    >
      <ProjectConnections
        projectId={projectId}
        projectGitUrl={project.gitUrl}
        integrations={integrations.filter(
          (integration) => integration.category === "issue_tracker",
        )}
        slackIntegrations={integrations.filter(
          (integration) => integration.kind === "slack",
        )}
        githubAppConfigured={getGitHubAppConfig() !== null}
        slackConfigured={isSlackConfigured()}
        mcpConnections={
          Array.isArray(mcpConnectionsResponse.data)
            ? mcpConnectionsResponse.data
            : []
        }
        presets={
          Array.isArray(mcpPresetsResponse.data) ? mcpPresetsResponse.data : []
        }
        connectors={
          Array.isArray(connectorsResponse.data) ? connectorsResponse.data : []
        }
        automations={
          Array.isArray(automationsResponse.data)
            ? automationsResponse.data
            : []
        }
        stepGrants={stepGrantsByKey(stepDefinitions)}
        steps={stepConnectorUsage(stepDefinitions)}
      />
    </SettingsPage>
  );
}

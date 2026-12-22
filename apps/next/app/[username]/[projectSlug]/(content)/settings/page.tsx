import { Stack, Typography } from "@mui/material";
import { ProjectAutomationsPanel } from "@/components/settings/project-automations-panel";
import { ProjectChatDefaultsPanel } from "@/components/settings/project-chat-defaults-panel";
import {
  loadSettingsProject,
  SettingsPage,
  type SettingsPageProps,
} from "./_lib/settings-page";

export default async function ProjectSettingsPage({
  params,
}: SettingsPageProps) {
  const route = await params;
  const { project, requestHeaders, scarnApiClient } =
    await loadSettingsProject(route);
  const projectId = project.id;
  const [automationsResponse, chatDefaultsResponse] = await Promise.all([
    scarnApiClient.api
      .projects({ projectId })
      .automations.get({ headers: requestHeaders }),
    scarnApiClient.api
      .projects({ projectId })
      ["chat-defaults"].get({ headers: requestHeaders }),
  ]);
  const automations = Array.isArray(automationsResponse.data)
    ? automationsResponse.data
    : [];
  const chatDefaults = chatDefaultsResponse.data ?? null;

  return (
    <SettingsPage
      title="General"
      description="How chats and automations in this project behave."
    >
      {chatDefaults ? (
        <Stack spacing={2} component="section">
          <Typography variant="h6">Chat defaults</Typography>
          <Typography variant="body2" color="text.secondary">
            The prompt, environment, git access, limits and tools every new chat
            about this project starts with. Someone starting a chat can still
            pick its environment and git settings.
          </Typography>
          <ProjectChatDefaultsPanel
            projectId={projectId}
            initialChatDefaults={chatDefaults}
          />
        </Stack>
      ) : null}
      <Stack spacing={2} component="section">
        <Typography variant="h6">Automations</Typography>
        <Typography variant="body2" color="text.secondary">
          Automations start steps and pipelines when work items change. A
          project automation that&apos;s on runs for every top-level work item;
          switch it on or off in Pipelines &amp; Automations. Attach a work-item
          automation from a work item&apos;s page.
        </Typography>
        <ProjectAutomationsPanel automations={automations} />
      </Stack>
    </SettingsPage>
  );
}

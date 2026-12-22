import { Stack, Typography } from "@mui/material";
import { ProjectCollaboratorsPanel } from "@/components/settings/project-collaborators-panel";
import {
  loadSettingsProject,
  SettingsPage,
  type SettingsPageProps,
} from "../_lib/settings-page";

export default async function ProjectMembersSettingsPage({
  params,
}: SettingsPageProps) {
  const { project, requestHeaders, scarnApiClient } =
    await loadSettingsProject(await params);
  const projectId = project.id;
  const [membersResponse, invitesResponse] = await Promise.all([
    scarnApiClient.api
      .projects({ projectId })
      .members.get({ headers: requestHeaders }),
    scarnApiClient.api
      .projects({ projectId })
      .invites.get({ headers: requestHeaders }),
  ]);

  return (
    <SettingsPage
      title="Members"
      description="Who can work on this project and what they can do."
    >
      <Stack spacing={2} component="section">
        <Typography variant="h6">Collaborators</Typography>
        <Typography variant="body2" color="text.secondary">
          Invite people to collaborate on this project and choose what each
          member can do. Pending invites can be revoked at any time.
        </Typography>
        <ProjectCollaboratorsPanel
          projectId={projectId}
          initialMembers={
            Array.isArray(membersResponse.data) ? membersResponse.data : []
          }
          initialInvites={
            Array.isArray(invitesResponse.data) ? invitesResponse.data : []
          }
        />
      </Stack>
    </SettingsPage>
  );
}

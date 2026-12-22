import { Stack, Typography } from "@mui/material";
import { ProjectArtifactsPanel } from "@/components/settings/project-artifacts-panel";
import { ProjectArtifactSharesPanel } from "@/components/settings/project-artifact-shares-panel";
import {
  loadSettingsProject,
  SettingsPage,
  type SettingsPageProps,
} from "../_lib/settings-page";

export default async function ProjectStorageSettingsPage({
  params,
}: SettingsPageProps) {
  const { project, requestHeaders, scarnApiClient } =
    await loadSettingsProject(await params);
  const projectId = project.id;
  const [artifactsResponse, artifactSharesResponse] = await Promise.all([
    scarnApiClient.api
      .projects({ projectId })
      .artifacts.get({ headers: requestHeaders }),
    scarnApiClient.api
      .projects({ projectId })
      ["artifact-shares"].get({ headers: requestHeaders }),
  ]);

  return (
    <SettingsPage
      title="Storage"
      description="Files your runs produced and the public links to them."
    >
      <Stack spacing={2} component="section">
        <Typography variant="h6">Artifacts</Typography>
        <Typography variant="body2" color="text.secondary">
          Files your pipeline steps produced (traces, screenshots, logs) across
          this project. Delete artifacts you no longer need to free up storage.
        </Typography>
        <ProjectArtifactsPanel
          projectId={projectId}
          initialArtifacts={artifactsResponse.data?.artifacts ?? []}
          initialHasMore={artifactsResponse.data?.hasMore ?? false}
        />
      </Stack>
      <Stack spacing={2} component="section">
        <Typography variant="h6">Active share links</Typography>
        <Typography variant="body2" color="text.secondary">
          Public links to artifact bundles in this project. Anyone with a link
          can view its bundle until the bundle expires or you revoke the link.
        </Typography>
        <ProjectArtifactSharesPanel
          projectId={projectId}
          initialShares={artifactSharesResponse.data?.shares ?? []}
          initialHasMore={artifactSharesResponse.data?.hasMore ?? false}
        />
      </Stack>
    </SettingsPage>
  );
}

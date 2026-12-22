import { Stack, Typography } from "@mui/material";
import { ProjectArtifactSharesPanel } from "@/components/settings/project-artifact-shares-panel";
import { RunOutputsLink } from "@/components/settings/run-outputs-link";
import {
  loadSettingsProject,
  SettingsPage,
  type SettingsPageProps,
} from "../_lib/settings-page";

export default async function ProjectStorageSettingsPage({
  params,
}: SettingsPageProps) {
  const routeParams = await params;
  const { project, requestHeaders, scarnApiClient } =
    await loadSettingsProject(routeParams);
  const projectId = project.id;
  const artifactSharesResponse = await scarnApiClient.api
    .projects({ projectId })
    ["artifact-shares"].get({ headers: requestHeaders });

  return (
    <SettingsPage
      title="Storage"
      description="Where your runs' files live and the public links to them."
    >
      <Stack spacing={2} component="section">
        <Typography variant="h6">Run outputs</Typography>
        <RunOutputsLink
          filesHref={`/${routeParams.username}/${routeParams.projectSlug}/settings/files`}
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

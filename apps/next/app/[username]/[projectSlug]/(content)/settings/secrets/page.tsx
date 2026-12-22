import { Stack, Typography } from "@mui/material";
import { ProjectSecretsPanel } from "@/components/settings/project-secrets-panel";
import {
  loadSettingsProject,
  SettingsPage,
  type SettingsPageProps,
} from "../_lib/settings-page";

export default async function ProjectSecretsSettingsPage({
  params,
}: SettingsPageProps) {
  const { project, requestHeaders, scarnApiClient } =
    await loadSettingsProject(await params);
  const projectId = project.id;
  const [secretsResponse, secretUsagesResponse] = await Promise.all([
    scarnApiClient.api
      .projects({ projectId })
      .secrets.get({ headers: requestHeaders }),
    scarnApiClient.api
      .projects({ projectId })
      ["secret-usages"].get({ headers: requestHeaders }),
  ]);

  return (
    <SettingsPage
      title="Secrets"
      description="Encrypted values your environments use by name."
    >
      <Stack spacing={2} component="section">
        <Typography variant="h6">Secrets</Typography>
        <Typography variant="body2" color="text.secondary">
          Save API keys and other values your environments need, then use them
          by name. Values are encrypted and can&apos;t be viewed again after you
          save them. A worker that sets the same name in its own{" "}
          <code>.scarn/.env</code> uses its value instead.
        </Typography>
        <ProjectSecretsPanel
          projectId={projectId}
          initialSecrets={
            Array.isArray(secretsResponse.data) ? secretsResponse.data : []
          }
          usages={
            Array.isArray(secretUsagesResponse.data)
              ? secretUsagesResponse.data
              : []
          }
        />
      </Stack>
    </SettingsPage>
  );
}

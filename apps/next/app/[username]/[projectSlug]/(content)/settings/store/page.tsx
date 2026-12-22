import { Stack, Typography } from "@mui/material";
import { ProjectStorePanel } from "@/components/settings/project-store-panel";
import { ProjectStoreUsage } from "@/components/settings/project-store-usage";
import {
  loadSettingsProject,
  SettingsPage,
  type SettingsPageProps,
  type SettingsSearchParams,
} from "../_lib/settings-page";

export default async function ProjectStoreSettingsPage({
  params,
  searchParams,
}: SettingsPageProps & { searchParams: Promise<SettingsSearchParams> }) {
  const [{ project, requestHeaders, scarnApiClient }, query] =
    await Promise.all([loadSettingsProject(await params), searchParams]);
  const projectId = project.id;
  const projectApi = scarnApiClient.api.projects({ projectId });
  const [namespacesResponse, usageResponse, membersResponse] =
    await Promise.all([
      projectApi.store.namespaces.get({ headers: requestHeaders }),
      projectApi.store.usage.get({ headers: requestHeaders }),
      projectApi.members.get({ headers: requestHeaders }),
    ]);
  const namespaces = Array.isArray(namespacesResponse.data)
    ? namespacesResponse.data
    : [];
  const requested =
    typeof query["namespace"] === "string" ? query["namespace"] : null;
  const namespace =
    namespaces.find((summary) => summary.namespace === requested)?.namespace ??
    namespaces[0]?.namespace ??
    null;
  const entriesResponse =
    namespace === null
      ? null
      : await projectApi.store.get({
          headers: requestHeaders,
          query: { namespace },
        });
  const writers = Object.fromEntries(
    (Array.isArray(membersResponse.data) ? membersResponse.data : []).map(
      (member) => [member.userId, member.username],
    ),
  );

  return (
    <SettingsPage
      title="Store"
      description="Small JSON values your code steps keep between runs."
    >
      {usageResponse.data ? (
        <Stack spacing={2} component="section">
          <Typography variant="h6">Usage</Typography>
          <ProjectStoreUsage usage={usageResponse.data} />
        </Stack>
      ) : null}
      <Stack spacing={2} component="section">
        <Typography variant="h6">Entries</Typography>
        <Typography variant="body2" color="text.secondary">
          Code steps read and write these values with <code>ctx.store</code>;
          you can also change them here or with <code>scarn store</code>. Each
          entry has a version that goes up on every write.
        </Typography>
        <ProjectStorePanel
          key={namespace ?? ""}
          projectId={projectId}
          namespaces={namespaces}
          namespace={namespace}
          initialEntries={entriesResponse?.data?.items ?? []}
          initialNextAfter={entriesResponse?.data?.nextAfter ?? null}
          writers={writers}
        />
      </Stack>
    </SettingsPage>
  );
}

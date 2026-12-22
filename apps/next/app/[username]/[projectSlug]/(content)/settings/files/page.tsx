import type { RunOutputsEntryContract } from "@scarn/api/frontend-contracts";
import type { FilesListing } from "@/components/settings/files/files-browser";
import { FilesPageClient } from "@/components/settings/files/files-page-client";
import { resolveRunsLabels } from "@/components/settings/files/files-crumbs";
import {
  FILES_PAGE_SIZE,
  FILES_SEARCH_MIN_LENGTH,
  filesSearchQuery,
  parseFilesView,
  runOutputsQuery,
  filesViewQuery,
  projectFilesQuery,
  type RunOutputsQuery,
} from "@/components/settings/files/files-location";
import {
  loadSettingsProject,
  SettingsPage,
  type SettingsPageProps,
  type SettingsSearchParams,
} from "../_lib/settings-page";

const EMPTY_PAGE = { items: [], nextAfter: null };

const newestOf = (items: RunOutputsEntryContract[]): string | null =>
  items.reduce<string | null>(
    (newest, item) =>
      newest === null || item.updatedAt > newest ? item.updatedAt : newest,
    null,
  );

export default async function ProjectFilesSettingsPage({
  params,
  searchParams,
}: SettingsPageProps & { searchParams: Promise<SettingsSearchParams> }) {
  const [{ project, requestHeaders, scarnApiClient }, query] =
    await Promise.all([loadSettingsProject(await params), searchParams]);
  const projectId = project.id;
  const projectApi = scarnApiClient.api.projects({ projectId });
  const view = parseFilesView(query);
  const { location } = view;

  const listRunOutputs = async (runsQuery: RunOutputsQuery, sort = view.sort) =>
    projectApi["run-outputs"].get({
      headers: requestHeaders,
      query: { ...runsQuery, sort, limit: FILES_PAGE_SIZE },
    });

  const loadRunsLabels = () =>
    location.area === "runs"
      ? resolveRunsLabels(location, async (levelQuery) => {
          const { data } = await listRunOutputs(levelQuery, "modified");
          return data?.items ?? [];
        })
      : Promise.resolve({});

  const loadListing = async (): Promise<FilesListing> => {
    if (view.q) {
      const [page, labels] = await Promise.all([
        view.q.length < FILES_SEARCH_MIN_LENGTH
          ? null
          : projectApi.files.search.get({
              headers: requestHeaders,
              query: filesSearchQuery(view),
            }),
        loadRunsLabels(),
      ]);
      return { area: "search", page: page?.data ?? EMPTY_PAGE, labels };
    }
    if (location.area === "runs") {
      const [page, labels] = await Promise.all([
        listRunOutputs(runOutputsQuery(location)),
        loadRunsLabels(),
      ]);
      return { area: "runs", page: page.data ?? EMPTY_PAGE, labels };
    }
    const atRoot = location.path === "/";
    const [page, runsRoot] = await Promise.all([
      projectApi.files.get({
        headers: requestHeaders,
        query: projectFilesQuery(view),
      }),
      atRoot ? listRunOutputs({}, "modified") : null,
    ]);
    return {
      area: "project",
      page: page.data ?? EMPTY_PAGE,
      runsUpdatedAt: newestOf(runsRoot?.data?.items ?? []),
    };
  };

  const [listing, usageResponse, membersResponse] = await Promise.all([
    loadListing(),
    projectApi.files.usage.get({ headers: requestHeaders }),
    projectApi.members.get({ headers: requestHeaders }),
  ]);
  const writers = Object.fromEntries(
    (Array.isArray(membersResponse.data) ? membersResponse.data : []).map(
      (member) => [member.userId, member.username],
    ),
  );

  return (
    <SettingsPage
      title="Files"
      description="Documents and media your team and code steps share, and the outputs your runs wrote."
    >
      <FilesPageClient
        key={filesViewQuery(view)}
        projectId={projectId}
        view={view}
        listing={listing}
        usage={usageResponse.data ?? null}
        writers={writers}
      />
    </SettingsPage>
  );
}

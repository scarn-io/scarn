import { getServerSession } from "@/app/_lib/auth";
import {
  getScarnApiClient,
  getScarnApiRequestHeaders,
} from "@/app/_lib/scarn-api-client";
import { resolveProjectBySlug } from "@/app/(protected)/projects/_lib/project-work-items-server";
import { isProjectMember } from "@/app/_lib/project-membership";
import { projectSubPath } from "@/app/(protected)/projects/_lib/project-routing";
import { ENVIRONMENT_QUERY_PARAM } from "@/components/environments/environment-format";
import { EnvironmentsPage } from "@/components/environments/environments-page";
import { notFound } from "next/navigation";

const getSingleValue = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

// Environments are project configuration, so like Pipelines this is a
// member-only area (issue #150): a non-member gets a 404 even on a public
// project.
export default async function ProjectEnvironmentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ username: string; projectSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getServerSession();
  const { username, projectSlug } = await params;
  const resolvedSearchParams = await searchParams;
  const requestHeaders = await getScarnApiRequestHeaders();

  const project = await resolveProjectBySlug(
    username,
    projectSlug,
    requestHeaders,
  );

  if (!project || !isProjectMember(project, session?.user.id)) {
    notFound();
  }

  const scarnApiClient = await getScarnApiClient();
  const response = await scarnApiClient.api
    .projects({ projectId: project.id })
    ["environment-overview"].get({ headers: requestHeaders });

  const projectPath = projectSubPath(
    project.ownerUsername ?? username,
    project.slug,
  );

  return (
    <EnvironmentsPage
      environments={Array.isArray(response.data) ? response.data : []}
      loadFailed={!Array.isArray(response.data)}
      basePath={`${projectPath}/environments`}
      pipelinesPath={`${projectPath}/pipelines`}
      selectedName={
        getSingleValue(resolvedSearchParams[ENVIRONMENT_QUERY_PARAM]) ?? null
      }
    />
  );
}

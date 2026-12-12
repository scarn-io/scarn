import { getServerSession } from "@/app/_lib/auth";
import { getScarnApiRequestHeaders } from "@/app/_lib/scarn-api-client";
import { resolveProjectBySlug } from "@/app/(protected)/projects/_lib/project-work-items-server";
import {
  BuilderNoPermission,
  BuilderPage,
} from "@/components/pipeline-builder/builder-page";
import { notFound } from "next/navigation";

const getSingleValue = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

/**
 * The pipeline builder. Outside `(content)` so the workspace can fill the
 * main area. Members only, like Pipelines & Automations; a member without
 * `pipelines:write` is told so instead of seeing the builder.
 */
export default async function NewPipelinePage({
  params,
  searchParams,
}: {
  params: Promise<{ username: string; projectSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getServerSession();
  const { username, projectSlug } = await params;
  const query = await searchParams;

  const project = await resolveProjectBySlug(
    username,
    projectSlug,
    await getScarnApiRequestHeaders(),
  );
  const membership = project?.memberships.find(
    (entry) => entry.userId === session?.user.id,
  );

  if (!project || !membership) {
    notFound();
  }

  if (!membership.permissions.includes("pipelines:write")) {
    return <BuilderNoPermission />;
  }

  return (
    <BuilderPage
      projectId={project.id}
      starterKey={getSingleValue(query["starter"]) ?? null}
      sessionId={getSingleValue(query["session"]) ?? null}
      welcome={getSingleValue(query["welcome"]) === "1"}
      tag={getSingleValue(query["tag"]) ?? null}
    />
  );
}

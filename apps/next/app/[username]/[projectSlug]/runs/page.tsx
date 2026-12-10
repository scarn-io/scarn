import { getScarnApiRequestHeaders } from "@/app/_lib/scarn-api-client";
import { resolveProjectBySlug } from "@/app/(protected)/projects/_lib/project-work-items-server";
import { legacyNewConversationHref } from "@/components/runs/legacy-run-redirects";
import { RunsList } from "@/components/runs/runs-list";
import { notFound, redirect } from "next/navigation";

/**
 * The Runs tab. No session check: a public project's guests see runs like
 * they see executions; the project layout has already settled visibility.
 * Every filter lives in the URL and is read on the client. The old
 * `?compose=1` link, which opened an inline composer here, now goes to the
 * project root's New task page.
 */
export default async function ProjectRunsPage({
  params,
  searchParams,
}: {
  params: Promise<{ username: string; projectSlug: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { username, projectSlug } = await params;
  if ((await searchParams)?.["compose"] === "1") {
    redirect(legacyNewConversationHref(username, projectSlug));
  }

  const project = await resolveProjectBySlug(
    username,
    projectSlug,
    await getScarnApiRequestHeaders(),
  );

  if (!project) {
    notFound();
  }

  return <RunsList projectId={project.id} />;
}

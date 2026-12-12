import { getServerSession } from "@/app/_lib/auth";
import { getScarnApiRequestHeaders } from "@/app/_lib/scarn-api-client";
import { resolveProjectBySlug } from "@/app/(protected)/projects/_lib/project-work-items-server";
import { isProjectMember } from "@/app/_lib/project-membership";
import { SetupPage } from "@/components/setups/setup-page";
import { notFound } from "next/navigation";

// Like the Pipelines page, a setup's page is member-only.
export default async function ProjectSetupPage({
  params,
}: {
  params: Promise<{ username: string; projectSlug: string; key: string }>;
}) {
  const session = await getServerSession();
  const { username, projectSlug, key } = await params;

  const project = await resolveProjectBySlug(
    username,
    projectSlug,
    await getScarnApiRequestHeaders(),
  );

  if (!project || !isProjectMember(project, session?.user.id)) {
    notFound();
  }

  return <SetupPage projectId={project.id} setupKey={key} />;
}

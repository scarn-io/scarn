import { notFound, redirect } from "next/navigation";
import { projectSubPath } from "@/app/(protected)/projects/_lib/project-routing";
import { PageHeader } from "@/components/page-header";
import { ProjectSetup } from "@/components/setup/project-setup";
import { loadProjectViewer } from "../../_lib/project-viewer";

/**
 * Onboarding for a new project (`docs/plans/cli-first-setup.md`, decision
 * 13): four milestones and the next command, then off to the pipeline
 * builder once one of the viewer's own machines is online with an AI.
 * Only members have machines to set up; anyone else lands on Work Items.
 */
export default async function ProjectSetupPage({
  params,
}: {
  params: Promise<{ username: string; projectSlug: string }>;
}) {
  const { username, projectSlug } = await params;
  const { resolution, isMember } = await loadProjectViewer(
    username,
    projectSlug,
  );
  if (resolution.status !== "ok") {
    notFound();
  }
  if (!isMember) {
    redirect(projectSubPath(username, projectSlug, "work-items"));
  }

  return (
    <>
      <PageHeader
        title="Put your AI to work"
        description="One command in your repo signs you in, connects the AI you already use and starts a worker. Code and keys stay on your machine. This page updates by itself."
      />
      <ProjectSetup
        projectId={resolution.project.id}
        username={username}
        projectSlug={resolution.project.slug}
      />
    </>
  );
}

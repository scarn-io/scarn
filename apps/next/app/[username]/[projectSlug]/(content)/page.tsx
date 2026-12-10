import { notFound, redirect } from "next/navigation";
import {
  DEMO_ACCOUNT_USERNAME,
  DEMO_PROJECT_SLUG,
} from "@scarn/core/demo-project/demo-account";
import { projectSubPath } from "@/app/(protected)/projects/_lib/project-routing";
import { NewTaskHome } from "@/components/new-task/new-task-home";
import { loadProjectViewer } from "../_lib/project-viewer";

/**
 * The project root. A member gets the New task page; a non-member viewer of
 * a public project (who can't start Tasks) lands on Work Items. The seeded
 * demo project's Overview/guest-tour experience lives at `/tour`
 * (`(content)/tour/page.tsx`), so the landing site's CTA and the demo's own
 * guest tour still get a real page to point at.
 *
 * Membership comes from `loadProjectViewer`, the same request-cached
 * resolution the layout used to gate the route, so this costs no fetch of
 * its own.
 */
export default async function ProjectRootPage({
  params,
}: {
  params: Promise<{ username: string; projectSlug: string }>;
}) {
  const { username, projectSlug } = await params;
  const isDemoProject =
    username === DEMO_ACCOUNT_USERNAME && projectSlug === DEMO_PROJECT_SLUG;
  if (isDemoProject) {
    redirect(projectSubPath(username, projectSlug, "tour"));
  }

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

  return <NewTaskHome projectId={resolution.project.id} />;
}

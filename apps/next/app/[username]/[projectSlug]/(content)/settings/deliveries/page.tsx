import { notFound } from "next/navigation";
import { loadProjectViewer } from "../../../_lib/project-viewer";
import { ProjectDeliveriesPanel } from "@/components/settings/project-deliveries-panel";

export default async function ProjectDeliveriesPage({
  params,
}: {
  params: Promise<{ username: string; projectSlug: string }>;
}) {
  const { username, projectSlug } = await params;
  const { session, resolution, isMember } = await loadProjectViewer(
    username,
    projectSlug,
  );
  if (resolution.status !== "ok" || !isMember) notFound();
  const membership = resolution.project.memberships.find(
    (entry) => entry.userId === session?.user.id,
  );
  if (!membership?.permissions.includes("executions:read")) notFound();
  return <ProjectDeliveriesPanel projectId={resolution.project.id} />;
}

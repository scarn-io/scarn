import type { ReactNode } from "react";
import { Box } from "@mui/material";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { ProjectSettingsNav } from "@/components/settings/project-settings-nav";
import { loadProjectViewer } from "../../_lib/project-viewer";

export default async function ProjectSettingsLayout({
  children,
  params,
}: {
  children: ReactNode;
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

  return (
    <Box sx={{ pb: 10 }}>
      <PageHeader
        title="Settings"
        description="Manage this project's members, connections, secrets and storage."
      />
      <ProjectSettingsNav
        settingsHref={`/${username}/${projectSlug}/settings`}
        canReadExecutions={
          membership?.permissions.includes("executions:read") ?? false
        }
      >
        {children}
      </ProjectSettingsNav>
    </Box>
  );
}

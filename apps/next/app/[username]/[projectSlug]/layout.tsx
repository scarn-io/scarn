import { notFound, redirect } from "next/navigation";
import { Box } from "@mui/material";
import {
  DEMO_ACCOUNT_USERNAME,
  DEMO_PROJECT_SLUG,
} from "@scarn/core/demo-project/demo-account";
import { AppShell } from "@/components/app-shell";
import {
  ProjectSidebarFooter,
  ProjectSidebarNav,
} from "@/components/project-sidebar-nav";
import { ProjectConversionBanner } from "@/components/project-conversion-banner";
import { ProjectRouteProvider } from "@/components/project-route-context";
import { loadProjectViewer } from "./_lib/project-viewer";
import {
  loginRedirectPath,
  onboardingRedirectPath,
} from "@/app/_lib/callback-url";
import { getPersonalOrganizationId } from "@/app/_lib/personal-organization";

// This route tree is deliberately NOT under `(protected)`: a public project's
// work items, executions, logs, artifacts, and comments must be reachable by
// a fully anonymous visitor (issue #150), which the blanket
// `(protected)/layout.tsx` session redirect would otherwise block before this
// layout ever gets a chance to check the project's own visibility. This
// layout is therefore the sole gate for the whole `/{username}/{projectSlug}`
// subtree and reimplements the two pieces of `(protected)/layout.tsx` this
// tree still needs: the onboarding redirect and the `AppShell` chrome.
export const dynamic = "force-dynamic";

export default async function ProjectLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ username: string; projectSlug: string }>;
}) {
  const { username, projectSlug } = await params;
  const { session, resolution, isMember } = await loadProjectViewer(
    username,
    projectSlug,
  );

  // Mirrors `(protected)/layout.tsx`: a signed-in user who hasn't chosen a
  // username yet is sent to onboarding on every page, project pages included.
  if (session && !session.user.usernameChosen) {
    redirect(await onboardingRedirectPath());
  }

  // No session at all, and the project didn't grant a public-read fallback
  // (i.e. it's private, or doesn't exist) — same outcome as today, where
  // `(protected)/layout.tsx` redirects before a private project is ever
  // considered.
  if (resolution.status === "unauthenticated") {
    redirect(await loginRedirectPath());
  }

  // Unknown project, or a logged-in non-member of a private project — hard
  // 404, exactly as today.
  if (resolution.status === "not-found") {
    notFound();
  }

  const { project } = resolution;
  const viewerMembership = project.memberships.find(
    (m) => m.userId === session?.user.id,
  );
  const role = viewerMembership?.role ?? null;
  const permissions = viewerMembership?.permissions ?? [];
  const isDemoProject =
    username === DEMO_ACCOUNT_USERNAME && project.slug === DEMO_PROJECT_SLUG;

  return (
    <AppShell
      initialUser={session?.user ?? null}
      personalOrgId={
        session ? await getPersonalOrganizationId(session.user.id) : null
      }
      title={project.name}
      currentProject={{
        name: project.name,
        ownerUsername: username,
        slug: project.slug,
      }}
      sidebarContent={
        <ProjectSidebarNav
          username={username}
          projectSlug={project.slug}
          projectId={project.id}
          isMember={isMember}
          isDemoProject={isDemoProject}
        />
      }
      sidebarFooter={
        isMember ? (
          <ProjectSidebarFooter
            username={username}
            projectSlug={project.slug}
          />
        ) : undefined
      }
    >
      <ProjectRouteProvider
        username={username}
        projectSlug={project.slug}
        projectId={project.id}
        isMember={isMember}
        role={role}
        permissions={permissions}
        gitUrl={project.gitUrl}
      >
        <ProjectConversionBanner />
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
          }}
        >
          {children}
        </Box>
      </ProjectRouteProvider>
    </AppShell>
  );
}

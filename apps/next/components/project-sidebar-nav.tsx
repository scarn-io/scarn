"use client";

/**
 * A project's navigation in the `AppShell` sidebar: the page links in the
 * middle section with the Recent runs under them, and Settings in the footer
 * next to the profile menu.
 */

import AddIcon from "@mui/icons-material/Add";
import DashboardOutlinedIcon from "@mui/icons-material/DashboardOutlined";
import InboxOutlinedIcon from "@mui/icons-material/InboxOutlined";
import AccountTreeOutlinedIcon from "@mui/icons-material/AccountTreeOutlined";
import DnsOutlinedIcon from "@mui/icons-material/DnsOutlined";
import PlayCircleOutlineIcon from "@mui/icons-material/PlayCircleOutline";
import MoveToInboxOutlinedIcon from "@mui/icons-material/MoveToInboxOutlined";
import SettingsOutlinedIcon from "@mui/icons-material/SettingsOutlined";
import { usePathname } from "next/navigation";
import { projectSubPath } from "@/app/(protected)/projects/_lib/project-routing";
import { useInboxBadgeCount } from "./inbox/use-project-inbox";
import { ProjectSidebarRecent } from "./project-sidebar-recent";
import { SidebarNavLink, useSidebarRail } from "./sidebar-nav";

const NAV_ROUTES = [
  "tour",
  "inbox",
  "work-items",
  "runs",
  "pipelines",
  "environments",
] as const;
type NavRoute = (typeof NAV_ROUTES)[number];
/**
 * The only links a non-member viewer of a public project sees (issue #150).
 * Pipelines, Inbox, and Settings are all member-only areas — either purely
 * write affordances (Settings) or personal/config data never asked for in the
 * read-only spec (Pipelines, Inbox) — and their pages independently 404 a
 * non-member who navigates to them directly. Overview (`tour`) is in both
 * sets: it is the project's guest-facing landing page (the landing site's CTA
 * points straight at it), and it renders a member summary for members — but
 * it only ever appears on the demo project; see `isDemoProject`.
 */
const NON_MEMBER_NAV_ROUTES = new Set<NavRoute>(["tour", "work-items", "runs"]);
const NAV_LABELS: Record<NavRoute, string> = {
  tour: "Overview",
  inbox: "Inbox",
  "work-items": "Work Items",
  runs: "Runs",
  pipelines: "Pipelines & Automations",
  environments: "Environments",
};
const NAV_ICONS: Record<NavRoute, React.ReactElement> = {
  tour: <DashboardOutlinedIcon fontSize="small" />,
  inbox: <MoveToInboxOutlinedIcon fontSize="small" />,
  "work-items": <InboxOutlinedIcon fontSize="small" />,
  runs: <PlayCircleOutlineIcon fontSize="small" />,
  pipelines: <AccountTreeOutlinedIcon fontSize="small" />,
  environments: <DnsOutlinedIcon fontSize="small" />,
};

export function ProjectSidebarNav({
  username,
  projectSlug,
  projectId,
  isMember,
  isDemoProject,
}: {
  username: string;
  projectSlug: string;
  /** Reads the Inbox link's badge count and the Recent runs; members only. */
  projectId: string;
  /** Non-member viewers (issue #150) only get Work Items and Runs. */
  isMember: boolean;
  /**
   * Only the seeded demo project keeps an Overview link (its guest tour);
   * every other project's root is the New task page (`(content)/page.tsx`).
   */
  isDemoProject: boolean;
}) {
  const inboxCount = useInboxBadgeCount(isMember ? projectId : null);
  const pathname = usePathname();
  const rail = useSidebarRail();
  const projectBasePath = projectSubPath(username, projectSlug);
  const routes = NAV_ROUTES.filter(
    (route) =>
      (isMember || NON_MEMBER_NAV_ROUTES.has(route)) &&
      (isDemoProject || route !== "tour"),
  );

  return (
    <>
      {isMember && !isDemoProject ? (
        <SidebarNavLink
          href={projectBasePath}
          icon={<AddIcon fontSize="small" />}
          label="New task"
          active={pathname === projectBasePath}
        />
      ) : null}
      {routes.map((route) => (
        <SidebarNavLink
          key={route}
          href={`${projectBasePath}/${route}`}
          icon={NAV_ICONS[route]}
          label={NAV_LABELS[route]}
          badge={route === "inbox" ? inboxCount : 0}
        />
      ))}
      {isMember && !rail ? (
        <ProjectSidebarRecent
          username={username}
          projectSlug={projectSlug}
          projectId={projectId}
        />
      ) : null}
    </>
  );
}

/**
 * The project's Settings link for the sidebar footer. Members only: the
 * layout leaves the footer out for a non-member, so no empty row is drawn.
 */
export function ProjectSidebarFooter({
  username,
  projectSlug,
}: {
  username: string;
  projectSlug: string;
}) {
  return (
    <SidebarNavLink
      href={`${projectSubPath(username, projectSlug)}/settings`}
      icon={<SettingsOutlinedIcon fontSize="small" />}
      label="Settings"
    />
  );
}

"use client";

/**
 * Global chrome: a left sidebar (brand, a page-supplied middle section, the
 * profile menu and the collapse toggle) next to `main`. The sidebar collapses
 * to an icon rail on desktop (by choice, or while a page's own side pane is
 * shown; see `useCompactSidebar`) and becomes a temporary drawer below `md`.
 */

import MenuIcon from "@mui/icons-material/Menu";
import ViewSidebarOutlinedIcon from "@mui/icons-material/ViewSidebarOutlined";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Box,
  ButtonBase,
  Drawer,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import * as analytics from "@scarn/observability/analytics/browser";
import { authClient } from "@/app/_lib/auth-client";
import { AppShellProfileMenu } from "./app-shell-profile-menu";
import { type CurrentProject, ProjectSwitcher } from "./project-switcher";
import { SidebarPaneContext, SidebarRailContext } from "./sidebar-nav";

export const SIDEBAR_WIDTH = 248;
export const RAIL_WIDTH = 56;
export const SIDEBAR_COLLAPSED_STORAGE_KEY = "scarn.sidebar.collapsed";

type AppShellUser = {
  id: string;
  email: string | null | undefined;
  // Optional + nullable: un-onboarded users have no username yet.
  username?: string | null | undefined;
  name: string | null | undefined;
  image?: string | null | undefined;
};

const collapsedListeners = new Set<() => void>();

function subscribeCollapsed(listener: () => void) {
  collapsedListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    collapsedListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function readCollapsed() {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeCollapsed(collapsed: boolean) {
  try {
    window.localStorage.setItem(
      SIDEBAR_COLLAPSED_STORAGE_KEY,
      collapsed ? "1" : "0",
    );
  } catch {
    // Storage can be unavailable (private mode); the toggle still works
    // for this page view through the listeners below.
  }
  for (const listener of collapsedListeners) listener();
}

/** The server snapshot is always "expanded", so hydration never mismatches;
 * the stored choice is applied right after mount. */
function useSidebarCollapsed(): [boolean, (collapsed: boolean) => void] {
  const collapsed = useSyncExternalStore(
    subscribeCollapsed,
    readCollapsed,
    () => false,
  );
  return [collapsed, writeCollapsed];
}

function SidebarFrame({
  rail,
  user,
  personalOrgId,
  currentProject,
  onToggleCollapsed,
  footer,
  children,
}: {
  rail: boolean;
  user: AppShellUser | null;
  personalOrgId: string | null;
  currentProject: CurrentProject | undefined;
  /** Omitted in the mobile drawer, which is never a rail. */
  onToggleCollapsed?: () => void;
  footer?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <SidebarRailContext.Provider value={rail}>
      <Box
        component="nav"
        aria-label="Main"
        sx={{
          width: rail ? RAIL_WIDTH : SIDEBAR_WIDTH,
          height: "100%",
          display: "flex",
          flexDirection: "column",
          bgcolor: "var(--color-bg-header)",
          px: rail ? 1 : 1.25,
          py: 1.25,
          gap: 0.5,
          transition: "width 160ms ease",
          overflow: "hidden",
        }}
      >
        <ProjectSwitcher
          rail={rail}
          currentProject={currentProject}
          viewerUsername={user?.username}
          anonymous={!user}
        />

        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            overflowY: "auto",
            overflowX: "hidden",
            display: "flex",
            flexDirection: "column",
            gap: 0.5,
          }}
        >
          {children}
        </Box>

        {footer ? (
          <Box
            sx={{
              display: "flex",
              flexDirection: "column",
              gap: 0.5,
              pt: 1,
              borderTop: 1,
              borderColor: "divider",
            }}
          >
            {footer}
          </Box>
        ) : null}

        <Stack
          direction={rail ? "column" : "row"}
          alignItems="center"
          spacing={0.5}
          sx={{ pt: 1, borderTop: 1, borderColor: "divider" }}
        >
          {user ? (
            <AppShellProfileMenu
              rail={rail}
              userName={user.name}
              userUsername={user.username}
              userEmail={user.email}
              userImage={user.image}
              personalOrgId={personalOrgId}
            />
          ) : (
            // A non-member public-project viewer (issue #150) has no session
            // at all — there's nothing for a profile menu to show, and
            // "Sign out" would be nonsensical.
            <ButtonBase
              component={Link}
              href="/login"
              sx={{
                flex: rail ? "none" : 1,
                width: rail ? "100%" : undefined,
                py: 0.75,
                borderRadius: 1.5,
                border: 1,
                borderColor: "divider",
                fontSize: 13,
              }}
            >
              Log in
            </ButtonBase>
          )}
          {onToggleCollapsed ? (
            <Tooltip
              title={rail ? "Expand sidebar" : "Collapse sidebar"}
              placement="right"
            >
              <IconButton
                size="small"
                aria-label={rail ? "Expand sidebar" : "Collapse sidebar"}
                onClick={onToggleCollapsed}
                sx={{ color: "text.secondary" }}
              >
                <ViewSidebarOutlinedIcon sx={{ fontSize: 18 }} />
              </IconButton>
            </Tooltip>
          ) : null}
        </Stack>
      </Box>
    </SidebarRailContext.Provider>
  );
}

const PAGE_NAMES: Record<string, string> = {
  account: "Account",
  admin: "Admin",
  dashboard: "Dashboard",
  organizations: "Organization",
  projects: "Projects",
};

/** Fallback for the mobile bar's label when the layout passes no `title`. */
function pageNameFromPathname(pathname: string) {
  const segment = pathname.split("/")[1] ?? "";
  return PAGE_NAMES[segment] ?? "Projects";
}

export function AppShell({
  children,
  currentProject,
  initialUser,
  personalOrgId = null,
  sidebarContent,
  sidebarFooter,
  title,
}: {
  children: React.ReactNode;
  /** The project being viewed; the sidebar top shows "scarn" without it. */
  currentProject?: CurrentProject;
  initialUser?: AppShellUser | null;
  /** The viewer's own organization, for the profile menu's usage link. */
  personalOrgId?: string | null;
  /** The middle of the sidebar, between the brand and the profile menu. */
  sidebarContent?: React.ReactNode;
  /** Rows just above the profile menu, e.g. the project's Settings link. */
  sidebarFooter?: React.ReactNode;
  /** The current page's name, shown in the mobile top bar. */
  title?: string;
}) {
  const { data: session } = authClient.useSession();
  const user = session?.user ?? initialUser ?? null;
  const userId = user?.id;
  const userEmail = user?.email;
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  const [paneCount, setPaneCount] = useState(0);
  // Expanding over a page pane lasts until the path changes.
  const [expandedOn, setExpandedOn] = useState<string | null>(null);
  const registerPane = useCallback(() => {
    setPaneCount((count) => count + 1);
    return () => {
      setPaneCount((count) => count - 1);
    };
  }, []);
  const hasPane = paneCount > 0;
  const rail = collapsed || (hasPane && expandedOn !== pathname);
  const toggleRail = () => {
    if (rail) {
      setCollapsed(false);
      if (hasPane) setExpandedOn(pathname);
    } else if (hasPane) {
      setExpandedOn(null);
    } else {
      setCollapsed(true);
    }
  };
  // The drawer remembers the path it was opened on, so any navigation
  // closes it without an effect.
  const [drawerOpenedAt, setDrawerOpenedAt] = useState<string | null>(null);
  const mobileOpen = drawerOpenedAt !== null && drawerOpenedAt === pathname;

  useEffect(() => {
    if (!userId) return;
    analytics.identify(userId, { email: userEmail });
  }, [userId, userEmail]);

  return (
    <Box
      sx={{
        display: "flex",
        height: "100dvh",
        overflow: "hidden",
      }}
    >
      <Box
        sx={{
          display: { xs: "none", md: "flex" },
          flexShrink: 0,
          borderRight: 1,
          borderColor: "divider",
        }}
      >
        <SidebarFrame
          rail={rail}
          user={user}
          personalOrgId={personalOrgId}
          currentProject={currentProject}
          onToggleCollapsed={toggleRail}
          footer={sidebarFooter}
        >
          {sidebarContent}
        </SidebarFrame>
      </Box>
      <Drawer
        variant="temporary"
        open={mobileOpen}
        onClose={() => {
          setDrawerOpenedAt(null);
        }}
        sx={{ display: { xs: "block", md: "none" } }}
      >
        <SidebarFrame
          rail={false}
          user={user}
          personalOrgId={personalOrgId}
          currentProject={currentProject}
          footer={sidebarFooter}
        >
          {sidebarContent}
        </SidebarFrame>
      </Drawer>
      <Box
        component="main"
        sx={{
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
        }}
      >
        <Box
          sx={{
            display: { xs: "flex", md: "none" },
            alignItems: "center",
            gap: 1,
            height: 48,
            flexShrink: 0,
            px: 1,
            borderBottom: 1,
            borderColor: "divider",
            bgcolor: "var(--color-bg-header)",
          }}
        >
          <IconButton
            size="small"
            aria-label="Open navigation"
            onClick={() => {
              setDrawerOpenedAt(pathname);
            }}
          >
            <MenuIcon fontSize="small" />
          </IconButton>
          <Typography sx={{ fontSize: 14, fontWeight: 600 }} noWrap>
            {title ?? pageNameFromPathname(pathname)}
          </Typography>
        </Box>
        <SidebarPaneContext.Provider value={registerPane}>
          {children}
        </SidebarPaneContext.Provider>
      </Box>
    </Box>
  );
}

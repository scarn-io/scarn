"use client";

/** Rows for the middle of the `AppShell` sidebar, aware of the collapsed rail. */

import FolderOutlinedIcon from "@mui/icons-material/FolderOutlined";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Box, ButtonBase, Tooltip } from "@mui/material";
import { createContext, useContext, useEffect } from "react";

export const SidebarRailContext = createContext(false);

/** Whether the sidebar is currently the collapsed icon rail. */
export function useSidebarRail() {
  return useContext(SidebarRailContext);
}

/** Registers a page's own side pane; returns the unregister call. */
export const SidebarPaneContext = createContext<() => () => void>(
  () => () => {},
);

/**
 * For a page that adds its own vertical pane beside `main` (e.g. a run's step
 * rail): while it is mounted the `AppShell` sidebar shows as the icon rail, so
 * at most one text column of navigation sits beside the content. The user
 * can still expand it for this page; their stored choice is left alone.
 */
export function useCompactSidebar() {
  const register = useContext(SidebarPaneContext);
  useEffect(() => register(), [register]);
}

function SidebarNavBadge({
  count,
  onIcon,
}: {
  count: number;
  onIcon: boolean;
}) {
  return (
    <Box
      component="span"
      data-testid="sidebar-nav-badge"
      sx={{
        minWidth: onIcon ? 14 : 18,
        height: onIcon ? 14 : 18,
        px: onIcon ? 0.25 : 0.5,
        borderRadius: 9,
        bgcolor: "warning.main",
        color: "warning.contrastText",
        fontSize: onIcon ? 9 : 11,
        fontWeight: 700,
        lineHeight: onIcon ? "14px" : "18px",
        textAlign: "center",
        ...(onIcon ? { position: "absolute", top: -6, right: -8 } : {}),
      }}
    >
      {count > 99 ? "99+" : count}
    </Box>
  );
}

/**
 * A row in the sidebar's middle section. Shows only its icon (with a
 * tooltip) when the sidebar is collapsed to the rail.
 */
export function SidebarNavLink({
  href,
  icon,
  label,
  active,
  badge = 0,
}: {
  href: string;
  icon: React.ReactElement;
  label: string;
  /** Defaults to matching the current path against `href`. */
  active?: boolean;
  /** A count pill after the label, or on the icon in the rail; hidden at 0. */
  badge?: number;
}) {
  const rail = useSidebarRail();
  const pathname = usePathname();
  const isActive =
    active ??
    (href === "/"
      ? pathname === "/"
      : pathname === href || pathname.startsWith(`${href}/`));

  const row = (
    <ButtonBase
      component={Link}
      href={href}
      aria-label={rail ? label : undefined}
      aria-current={isActive ? "page" : undefined}
      sx={{
        width: "100%",
        justifyContent: rail ? "center" : "flex-start",
        gap: 1.25,
        px: rail ? 0 : 1.25,
        py: 0.75,
        borderRadius: 1.5,
        fontSize: 13.5,
        color: isActive ? "var(--color-text)" : "var(--color-text-muted)",
        bgcolor: isActive ? "var(--color-bg-hover)" : "transparent",
        "&:hover": {
          bgcolor: "var(--color-bg-hover)",
          color: "var(--color-text)",
        },
      }}
    >
      {rail && badge > 0 ? (
        <Box component="span" sx={{ position: "relative", display: "flex" }}>
          {icon}
          <SidebarNavBadge count={badge} onIcon />
        </Box>
      ) : (
        icon
      )}
      {rail ? null : (
        <Box
          component="span"
          sx={{
            flex: 1,
            textAlign: "left",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {label}
        </Box>
      )}
      {!rail && badge > 0 ? (
        <SidebarNavBadge count={badge} onIcon={false} />
      ) : null}
    </ButtonBase>
  );

  return rail ? (
    <Tooltip title={label} placement="right">
      {row}
    </Tooltip>
  ) : (
    row
  );
}

/** The sidebar's middle section outside a project. */
export function ProjectsSidebarNav() {
  return (
    <SidebarNavLink
      href="/"
      icon={<FolderOutlinedIcon fontSize="small" />}
      label="Projects"
    />
  );
}

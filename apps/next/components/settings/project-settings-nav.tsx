"use client";

import NextLink from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Box, ButtonBase, Stack, Tab, Tabs, Typography } from "@mui/material";
import SettingsOutlinedIcon from "@mui/icons-material/SettingsOutlined";
import GroupOutlinedIcon from "@mui/icons-material/GroupOutlined";
import CableOutlinedIcon from "@mui/icons-material/CableOutlined";
import KeyOutlinedIcon from "@mui/icons-material/KeyOutlined";
import FolderOutlinedIcon from "@mui/icons-material/FolderOutlined";
import Inventory2OutlinedIcon from "@mui/icons-material/Inventory2Outlined";
import CallReceivedOutlinedIcon from "@mui/icons-material/CallReceivedOutlined";
import DataObjectOutlinedIcon from "@mui/icons-material/DataObjectOutlined";
import { useCompactSidebar } from "@/components/sidebar-nav";

const NAV_SECTIONS = [
  {
    heading: null,
    items: [{ path: "", label: "General", icon: SettingsOutlinedIcon }],
  },
  {
    heading: "Access",
    items: [{ path: "/members", label: "Members", icon: GroupOutlinedIcon }],
  },
  {
    heading: "Integrations",
    items: [
      { path: "/connections", label: "Connections", icon: CableOutlinedIcon },
      { path: "/secrets", label: "Secrets", icon: KeyOutlinedIcon },
    ],
  },
  {
    heading: "Activity",
    items: [
      { path: "/files", label: "Files", icon: FolderOutlinedIcon },
      { path: "/storage", label: "Storage", icon: Inventory2OutlinedIcon },
      { path: "/store", label: "Store", icon: DataObjectOutlinedIcon },
      {
        path: "/deliveries",
        label: "Deliveries",
        icon: CallReceivedOutlinedIcon,
      },
    ],
  },
];

export function ProjectSettingsNav({
  settingsHref,
  canReadExecutions,
  children,
}: {
  settingsHref: string;
  canReadExecutions: boolean;
  children: ReactNode;
}) {
  useCompactSidebar();
  const pathname = usePathname();
  const sections = NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter(
      (item) => item.path !== "/deliveries" || canReadExecutions,
    ),
  }));
  const items = sections.flatMap((section) => section.items);
  const current = items.find((item) => {
    const href = `${settingsHref}${item.path}`;
    return (
      pathname === href || (item.path !== "" && pathname.startsWith(`${href}/`))
    );
  });

  return (
    <>
      <Tabs
        value={current?.path ?? false}
        aria-label="Settings sections"
        variant="scrollable"
        scrollButtons="auto"
        sx={{
          display: { xs: "flex", md: "none" },
          borderBottom: 1,
          borderColor: "divider",
          mb: 3,
        }}
      >
        {items.map((item) => (
          <Tab
            key={item.path}
            value={item.path}
            label={item.label}
            component={NextLink}
            href={`${settingsHref}${item.path}`}
            aria-current={item === current ? "page" : undefined}
          />
        ))}
      </Tabs>
      <Stack direction="row" spacing={4} alignItems="flex-start">
        <Box
          component="nav"
          aria-label="Settings sections"
          sx={{
            display: { xs: "none", md: "block" },
            width: 220,
            flexShrink: 0,
            position: "sticky",
            top: 16,
          }}
        >
          {sections.map((section) => (
            <Box key={section.heading ?? "general"}>
              {section.heading ? (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{
                    display: "block",
                    px: 1.5,
                    pt: 2,
                    pb: 0.5,
                    fontWeight: 600,
                  }}
                >
                  {section.heading}
                </Typography>
              ) : null}
              <Stack spacing={0.25}>
                {section.items.map((item) => (
                  <ButtonBase
                    key={item.path}
                    component={NextLink}
                    href={`${settingsHref}${item.path}`}
                    aria-current={item === current ? "page" : undefined}
                    sx={{
                      width: "100%",
                      justifyContent: "flex-start",
                      gap: 1.25,
                      px: 1.5,
                      py: 0.75,
                      borderRadius: 1,
                      color:
                        item === current
                          ? "var(--color-text)"
                          : "text.secondary",
                      bgcolor:
                        item === current
                          ? "var(--color-bg-hover)"
                          : "transparent",
                      "&:hover": {
                        bgcolor: "var(--color-bg-hover)",
                        color: "var(--color-text)",
                      },
                    }}
                  >
                    <Box sx={{ display: "flex" }}>
                      <item.icon fontSize="small" />
                    </Box>
                    <Typography variant="body2">{item.label}</Typography>
                  </ButtonBase>
                ))}
              </Stack>
            </Box>
          ))}
        </Box>
        <Box sx={{ flex: 1, minWidth: 0, maxWidth: 880 }}>{children}</Box>
      </Stack>
    </>
  );
}

"use client";

import DataUsageIcon from "@mui/icons-material/DataUsage";
import LogoutIcon from "@mui/icons-material/Logout";
import ManageAccountsIcon from "@mui/icons-material/ManageAccounts";
import Link from "next/link";
import {
  Avatar,
  Box,
  ButtonBase,
  Divider,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Typography,
} from "@mui/material";
import { useState } from "react";
import * as analytics from "@scarn/observability/analytics/browser";
import { authClient } from "@/app/_lib/auth-client";
import { getUserInitials } from "./user-initials";

export function AppShellProfileMenu({
  rail,
  userName,
  userUsername,
  userEmail,
  userImage,
  personalOrgId,
}: {
  rail: boolean;
  userName: string | null | undefined;
  userUsername: string | null | undefined;
  userEmail: string | null | undefined;
  userImage: string | null | undefined;
  /** Null until the user has an organization; the usage link is then hidden. */
  personalOrgId: string | null;
}) {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const handleSignOut = async () => {
    setIsSigningOut(true);
    try {
      await authClient.signOut();
      analytics.reset();
      window.location.assign("/login");
    } finally {
      setIsSigningOut(false);
      setAnchorEl(null);
    }
  };

  return (
    <>
      <ButtonBase
        aria-label="Open profile menu"
        aria-controls={anchorEl ? "app-shell-profile-menu" : undefined}
        aria-expanded={anchorEl ? "true" : undefined}
        aria-haspopup="menu"
        onClick={(event) => {
          setAnchorEl(event.currentTarget);
        }}
        sx={{
          flex: rail ? "none" : 1,
          justifyContent: "flex-start",
          gap: 1,
          px: 0.5,
          py: 0.5,
          borderRadius: 1.5,
          minWidth: 0,
          "&:hover": { bgcolor: "var(--color-bg-hover)" },
        }}
      >
        <Avatar
          src={userImage ?? undefined}
          alt={userName ?? userUsername ?? "User profile"}
          sx={{
            bgcolor: "color-mix(in srgb, var(--color-accent) 22%, transparent)",
            color: "primary.main",
            width: 28,
            height: 28,
            fontSize: 12,
            fontWeight: 600,
            border: "1px solid rgba(240, 246, 252, 0.12)",
          }}
        >
          {userImage ? null : getUserInitials(userUsername, userName)}
        </Avatar>
        {rail ? null : (
          <Typography sx={{ fontSize: 13 }} noWrap>
            {userUsername ?? userName}
          </Typography>
        )}
      </ButtonBase>
      <Menu
        id="app-shell-profile-menu"
        anchorEl={anchorEl}
        open={Boolean(anchorEl)}
        onClose={() => {
          if (!isSigningOut) setAnchorEl(null);
        }}
        anchorOrigin={{ vertical: "top", horizontal: "left" }}
        transformOrigin={{ vertical: "bottom", horizontal: "left" }}
      >
        {userName || userEmail ? (
          <Box sx={{ px: 2, py: 1.25, minWidth: 220 }}>
            {userName ? (
              <Typography sx={{ fontWeight: 600, fontSize: 14 }}>
                {userName}
              </Typography>
            ) : null}
            {userEmail ? (
              <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
                {userEmail}
              </Typography>
            ) : null}
          </Box>
        ) : null}
        {userName || userEmail ? <Divider /> : null}
        <MenuItem
          component={Link}
          href="/account/settings"
          onClick={() => {
            setAnchorEl(null);
          }}
        >
          <ListItemIcon>
            <ManageAccountsIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Account settings</ListItemText>
        </MenuItem>
        {personalOrgId ? (
          <MenuItem
            component={Link}
            href={`/organizations/${personalOrgId}/settings`}
            onClick={() => {
              setAnchorEl(null);
            }}
          >
            <ListItemIcon>
              <DataUsageIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>Organization usage</ListItemText>
          </MenuItem>
        ) : null}
        <MenuItem
          disabled={isSigningOut}
          onClick={() => {
            void handleSignOut();
          }}
        >
          <ListItemIcon>
            <LogoutIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>
            {isSigningOut ? "Signing out…" : "Sign out"}
          </ListItemText>
        </MenuItem>
      </Menu>
    </>
  );
}

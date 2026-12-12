"use client";

import { useState } from "react";
import NextLink from "next/link";
import type { SetupOwnerContract } from "@scarn/api/frontend-contracts";
import CheckIcon from "@mui/icons-material/Check";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { Box, Button, Chip, Menu, MenuItem, Stack } from "@mui/material";
import { alpha } from "@mui/material/styles";
import { useProjectPath } from "@/components/project-route-context";
import {
  OWNER_FILTERS,
  OWNER_LABELS,
  ownerOf,
  type OwnerFilter,
} from "./owner-filter";

/**
 * The owner badge (`From library`, `Custom`, `In git`) and, next to it, the
 * setup's secondary state (`Graduating`, `Upgrade available`). A setup's
 * badge links to its setup page.
 */
export function SetupOwnerBadges({ setup }: { setup: SetupOwnerContract }) {
  const path = useProjectPath();
  const label = OWNER_LABELS[ownerOf(setup)];
  return (
    <Stack
      direction="row"
      spacing={0.5}
      component="span"
      sx={{ display: "inline-flex", flexShrink: 0, verticalAlign: "middle" }}
    >
      {setup === null ? (
        <Chip size="small" variant="outlined" label={label} />
      ) : (
        <Chip
          size="small"
          variant="outlined"
          color="primary"
          label={label}
          clickable
          component={NextLink}
          href={path("pipelines", "setups", setup.key)}
        />
      )}
      {setup?.state === "graduating" ? (
        <Chip size="small" color="warning" variant="outlined" label="Graduating" />
      ) : null}
      {setup?.upgradeAvailable ? (
        <Chip
          size="small"
          color="info"
          variant="outlined"
          label="Upgrade available"
        />
      ) : null}
    </Stack>
  );
}

/**
 * The toolbar's Owner filter (`?owner=`): narrows the automation rows and
 * pipeline cards to those from the library, custom setups, or git.
 */
export function OwnerFilterMenu({
  active,
  ownerHref,
}: {
  active: OwnerFilter | null;
  ownerHref: (owner: OwnerFilter | null) => string;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const close = () => {
    setAnchor(null);
  };
  return (
    <>
      <Button
        size="small"
        color="inherit"
        endIcon={<ExpandMoreIcon />}
        aria-haspopup="menu"
        aria-expanded={anchor === null ? undefined : "true"}
        onClick={(event) => {
          setAnchor(event.currentTarget);
        }}
        sx={{
          flexShrink: 0,
          height: 32,
          px: 1.25,
          fontSize: 13,
          fontWeight: 400,
          border: 1,
          borderRadius: 1.5,
          borderColor: active === null ? "divider" : "primary.main",
          color: active === null ? "text.secondary" : "text.primary",
          backgroundColor: (theme) =>
            active === null
              ? "transparent"
              : alpha(theme.palette.primary.main, 0.08),
        }}
      >
        {active === null ? "Owner" : `Owner: ${OWNER_LABELS[active]}`}
      </Button>
      <Menu
        anchorEl={anchor}
        open={anchor !== null}
        onClose={close}
        slotProps={{ list: { "aria-label": "Owner" } }}
      >
        {[null, ...OWNER_FILTERS].map((owner) => (
          <MenuItem
            key={owner ?? ""}
            component={NextLink}
            href={ownerHref(owner)}
            selected={owner === active}
            onClick={close}
            sx={{ fontSize: 13.5, gap: 1 }}
          >
            <Box component="span" sx={{ flex: 1 }}>
              {owner === null ? "Any owner" : OWNER_LABELS[owner]}
            </Box>
            {owner === active ? <CheckIcon sx={{ fontSize: 16 }} /> : null}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

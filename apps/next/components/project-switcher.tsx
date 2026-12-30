"use client";

/**
 * The top of the sidebar: the current project's name (or "scarn" outside a
 * project) opening a menu of the viewer's projects grouped by owner, plus
 * "All projects" and "New project". The list loads the first time the menu
 * opens. Anonymous viewers get a plain brand with no menu.
 */

import AddIcon from "@mui/icons-material/Add";
import CheckIcon from "@mui/icons-material/Check";
import GridViewOutlinedIcon from "@mui/icons-material/GridViewOutlined";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import Image from "next/image";
import Link from "next/link";
import {
  Box,
  ButtonBase,
  CircularProgress,
  Divider,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  Menu,
  MenuItem,
  Tooltip,
  Typography,
} from "@mui/material";
import { useId, useState } from "react";
import type { ProjectContract } from "@scarn/api/frontend-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { projectPath } from "@/app/(protected)/projects/_lib/project-routing";

export type CurrentProject = {
  name: string;
  ownerUsername: string;
  slug: string;
};

type LoadState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; projects: ProjectContract[] };

type ProjectGroup = {
  owner: string;
  projects: ProjectContract[];
};

/** Groups by owner username, the viewer's own projects first. */
export function groupProjectsByOwner(
  projects: ProjectContract[],
  viewerUsername: string | null | undefined,
): ProjectGroup[] {
  const groups = new Map<string, ProjectContract[]>();
  for (const project of projects) {
    const owner = project.ownerUsername ?? viewerUsername ?? "";
    const group = groups.get(owner);
    if (group) group.push(project);
    else groups.set(owner, [project]);
  }
  return [...groups.entries()]
    .map(([owner, list]) => ({ owner, projects: list }))
    .sort((a, b) => {
      if (a.owner === viewerUsername) return -1;
      if (b.owner === viewerUsername) return 1;
      return a.owner.localeCompare(b.owner);
    });
}

function BrandIcon() {
  return (
    <Image
      src="/brand-icon.svg"
      alt="scarn logo"
      width={24}
      height={24}
      style={{
        display: "block",
        flexShrink: 0,
        borderRadius: "18%",
        boxShadow:
          "0 4px 12px -2px color-mix(in srgb, var(--color-accent) 30%, transparent)",
      }}
    />
  );
}

function BrandLabel({
  rail,
  currentProject,
}: {
  rail: boolean;
  currentProject: CurrentProject | undefined;
}) {
  if (rail) return null;
  if (!currentProject) {
    return (
      <Typography sx={{ fontSize: 14, fontWeight: 600, flex: 1 }} noWrap>
        scarn
      </Typography>
    );
  }
  return (
    <Box sx={{ minWidth: 0, flex: 1, textAlign: "left" }}>
      <Typography
        sx={{ fontSize: 11, color: "text.secondary", lineHeight: 1.2 }}
        noWrap
      >
        {currentProject.ownerUsername}
      </Typography>
      <Typography
        sx={{ fontSize: 13.5, fontWeight: 600, lineHeight: 1.3 }}
        noWrap
      >
        {currentProject.name}
      </Typography>
    </Box>
  );
}

const brandSx = (rail: boolean) => ({
  justifyContent: rail ? "center" : "flex-start",
  gap: 1,
  px: rail ? 0.5 : 0.75,
  py: 0.5,
  mb: 1,
  borderRadius: 1.5,
  minWidth: 0,
  color: "text.primary",
  "&:hover": { bgcolor: "var(--color-bg-hover)" },
});

export function ProjectSwitcher({
  rail,
  currentProject,
  viewerUsername,
  anonymous,
}: {
  rail: boolean;
  currentProject?: CurrentProject;
  viewerUsername?: string | null;
  /** No session: show the brand or project name with no menu. */
  anonymous: boolean;
}) {
  const menuId = useId();
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const [loadState, setLoadState] = useState<LoadState>({ status: "idle" });

  const load = async () => {
    setLoadState({ status: "loading" });
    try {
      const { data, error } =
        await getBrowserScarnApiClient().api.projects.get();
      if (error) throw new Error("Failed to load projects");
      setLoadState({
        status: "ready",
        projects: Array.isArray(data) ? data : [],
      });
    } catch {
      setLoadState({ status: "error" });
    }
  };

  const tooltip = currentProject?.name ?? "scarn";

  if (anonymous) {
    return (
      <Tooltip title={rail ? tooltip : ""} placement="right">
        <ButtonBase
          component={Link}
          href={
            currentProject
              ? projectPath(currentProject.ownerUsername, currentProject.slug)
              : "/"
          }
          aria-label={currentProject ? currentProject.name : "scarn home"}
          sx={brandSx(rail)}
        >
          <BrandIcon />
          <BrandLabel rail={rail} currentProject={currentProject} />
        </ButtonBase>
      </Tooltip>
    );
  }

  const close = () => {
    setAnchorEl(null);
  };

  const isCurrent = (owner: string, project: ProjectContract) =>
    currentProject?.ownerUsername === owner &&
    currentProject.slug === project.slug;

  return (
    <>
      <Tooltip title={rail ? tooltip : ""} placement="right">
        <ButtonBase
          aria-label="Switch project"
          aria-controls={anchorEl ? menuId : undefined}
          aria-expanded={anchorEl ? "true" : undefined}
          aria-haspopup="menu"
          onClick={(event) => {
            setAnchorEl(event.currentTarget);
            if (loadState.status === "idle" || loadState.status === "error") {
              void load();
            }
          }}
          sx={brandSx(rail)}
        >
          <BrandIcon />
          <BrandLabel rail={rail} currentProject={currentProject} />
          {rail ? null : (
            <KeyboardArrowDownIcon
              sx={{ fontSize: 16, color: "text.secondary" }}
            />
          )}
        </ButtonBase>
      </Tooltip>
      <Menu
        id={menuId}
        anchorEl={anchorEl}
        open={Boolean(anchorEl)}
        onClose={close}
        slotProps={{ paper: { sx: { minWidth: 240, maxHeight: 480 } } }}
      >
        {loadState.status === "ready" ? (
          groupProjectsByOwner(loadState.projects, viewerUsername).map(
            (group) => [
              <ListSubheader
                key={`owner-${group.owner}`}
                sx={{ lineHeight: 2.5 }}
              >
                {group.owner}
              </ListSubheader>,
              ...group.projects.map((project) => {
                const current = isCurrent(group.owner, project);
                return (
                  <MenuItem
                    key={project.id}
                    component={Link}
                    href={projectPath(group.owner, project.slug)}
                    selected={current}
                    onClick={close}
                  >
                    <ListItemText slotProps={{ primary: { noWrap: true } }}>
                      {project.name}
                    </ListItemText>
                    {current ? (
                      <CheckIcon
                        fontSize="small"
                        aria-label="Current project"
                        sx={{ ml: 1, color: "text.secondary" }}
                      />
                    ) : null}
                  </MenuItem>
                );
              }),
            ],
          )
        ) : loadState.status === "error" ? (
          <MenuItem disabled>
            <ListItemText>Couldn’t load projects</ListItemText>
          </MenuItem>
        ) : (
          <MenuItem disabled>
            <ListItemIcon>
              <CircularProgress size={16} />
            </ListItemIcon>
            <ListItemText>Loading projects…</ListItemText>
          </MenuItem>
        )}
        <Divider />
        <MenuItem component={Link} href="/" onClick={close}>
          <ListItemIcon>
            <GridViewOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>All projects</ListItemText>
        </MenuItem>
        <MenuItem component={Link} href="/projects/new" onClick={close}>
          <ListItemIcon>
            <AddIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>New project</ListItemText>
        </MenuItem>
      </Menu>
    </>
  );
}

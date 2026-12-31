"use client";

/**
 * The run attempt picker ("Latest attempt #2 ▾"), in the run header and the
 * step's status line.
 */

import ArrowDropDownIcon from "@mui/icons-material/ArrowDropDown";
import CheckIcon from "@mui/icons-material/Check";
import { Box, Button, Menu, MenuItem } from "@mui/material";
import { colors } from "@scarn/design-tokens";
import { useId } from "react";
import type { PipelineExecutionContract } from "@scarn/api/frontend-contracts";
import { useMenu } from "@/components/common/use-menu";
import {
  useIsProjectMember,
  useProjectRoute,
} from "@/components/project-route-context";
import { StatusPill } from "@/components/runs/run-status";
import type { ProjectRun } from "@/components/runs/runs-api";
import { useProjectMembers } from "@/components/work-items/use-project-members";
import {
  attemptOptions,
  attemptStartedText,
  attemptStarterName,
} from "./run-attempt-options";
import { latestAttemptNumber } from "./run-attempt-view";

const detailSx = { color: "text.secondary" } as const;

export function RunAttemptPicker({
  place,
  run,
  row,
  shownNumber,
  viewerUserId,
  onSelect,
}: {
  /** Where the picker is, which tells the page's two apart by name. */
  place: "run header" | "step bar";
  /** The whole run, not one attempt's view of it. */
  run: PipelineExecutionContract;
  /** The run's Runs-list row; `null` until it loads. */
  row: ProjectRun | null;
  shownNumber: number;
  viewerUserId: string | null;
  onSelect: (number: number) => void;
}) {
  const menu = useMenu();
  const buttonId = useId();
  const { projectId } = useProjectRoute();
  const isMember = useIsProjectMember();
  const options = attemptOptions(run, row);
  const { members } = useProjectMembers(
    projectId,
    isMember &&
      menu.open &&
      options.some(
        ({ startedByUserId }) =>
          startedByUserId !== null && startedByUserId !== viewerUserId,
      ),
  );
  const latest = shownNumber === latestAttemptNumber(run);
  const label = `${latest ? "Latest attempt" : "Attempt"} #${String(shownNumber)}`;

  return (
    <>
      <Button
        id={buttonId}
        aria-label={`${label}, ${place}`}
        variant="outlined"
        color="inherit"
        size="small"
        aria-haspopup="menu"
        aria-expanded={menu.open ? "true" : undefined}
        endIcon={<ArrowDropDownIcon />}
        onClick={menu.onOpen}
        sx={{
          flexShrink: 0,
          fontSize: 13,
          textTransform: "none",
          whiteSpace: "nowrap",
          borderColor: "divider",
          color: latest ? "text.primary" : colors.attentionFg,
        }}
      >
        {label}
      </Button>
      <Menu
        anchorEl={menu.anchorEl}
        open={menu.open}
        onClose={menu.onClose}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{
          list: { "aria-labelledby": buttonId },
          paper: { sx: { minWidth: 300 } },
        }}
      >
        {options.map((option) => {
          const shown = option.number === shownNumber;
          const startedAt = attemptStartedText(option.startedAt);
          const starter = attemptStarterName(option, {
            startedBy: run.startedBy,
            viewerUserId,
            members,
          });
          return (
            <MenuItem
              key={option.number}
              role="menuitemradio"
              aria-checked={shown}
              selected={shown}
              onClick={() => {
                menu.onClose();
                if (!shown) onSelect(option.number);
              }}
              sx={{ gap: 1, fontSize: 14 }}
            >
              <CheckIcon
                fontSize="small"
                sx={{ visibility: shown ? "visible" : "hidden" }}
              />
              <Box component="span" sx={{ flex: 1, whiteSpace: "normal" }}>
                <Box component="span" sx={{ fontWeight: 600 }}>
                  Attempt #{option.number}
                </Box>
                <Box
                  component="span"
                  sx={{ display: { xs: "none", sm: "inline" }, ...detailSx }}
                >
                  {" · "}
                </Box>
                <Box
                  component="span"
                  sx={{
                    ...detailSx,
                    display: { xs: "block", sm: "inline" },
                    fontSize: { xs: 12, sm: "inherit" },
                  }}
                >
                  {`Started by ${starter}`}
                  {startedAt ? ` · ${startedAt}` : null}
                </Box>
              </Box>
              <StatusPill status={option.status} />
            </MenuItem>
          );
        })}
      </Menu>
    </>
  );
}

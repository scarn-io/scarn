"use client";

/**
 * The step's `⋯` menu, at the end of the run header's step bar: what about
 * the selected visit isn't a tab. Its details (Tasks with their liveness
 * status, started/finished times, work branch, who resolved a wait and when,
 * routing) come first, then the step's actions (`actions`: "Re-run from
 * here", "Copy link to this step", …) and "View raw visit data (JSON)", which
 * opens the visit's JSON in a dialog.
 */

import MoreHorizIcon from "@mui/icons-material/MoreHoriz";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  ListItemText,
  Menu,
  MenuItem,
  Snackbar,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import { useState, type ReactNode } from "react";
import type { NodeVisitContract } from "@scarn/api/frontend-contracts";
import { useMenu } from "@/components/common/use-menu";
import {
  useIsProjectMember,
  useProjectRoute,
} from "@/components/project-route-context";
import { useProjectMembers } from "@/components/work-items/use-project-members";
import { capitalize } from "./execution-status-icon";
import { formatDateTime } from "./format-datetime";
import { JsonBlock } from "./json-block";
import { useVisitRouteChoices } from "./overrule-route-section";
import { describeRoutes, readVisitRouting } from "./overrule-routes";
import { runStatusWord } from "./step-thread-model";
import { visitTiming } from "./visit-labels";
import { latestVisitTask } from "./visit-status";

/** One action in the step's `⋯` menu. */
export type StepMenuAction = {
  key: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  /** Why the action is disabled, shown under its label. */
  disabledReason?: string | null;
};

export function StepActionsMenu({
  visit,
  actions,
  href,
  viewerUserId,
}: {
  /** The selected visit; `null` when the node hasn't been visited. */
  visit: NodeVisitContract | null;
  /** The step's actions, in order, before Copy link and the raw data. */
  actions: readonly StepMenuAction[];
  /** The step's path and query; "Copy link to this step" copies it as a URL. */
  href: string;
  viewerUserId: string | null;
}) {
  const menu = useMenu();
  const [rawOpen, setRawOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyLink = () => {
    void navigator.clipboard
      .writeText(new URL(href, window.location.origin).toString())
      .then(() => {
        setCopied(true);
      })
      .catch(() => {
        setCopied(false);
      });
  };

  return (
    <>
      <Tooltip title="Step details and actions">
        <IconButton
          size="small"
          aria-label="Step actions"
          aria-haspopup="menu"
          aria-expanded={menu.open ? "true" : undefined}
          onClick={menu.onOpen}
        >
          <MoreHorizIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      <Menu
        anchorEl={menu.anchorEl}
        open={menu.open}
        onClose={menu.onClose}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{ paper: { sx: { minWidth: 300, maxWidth: 420 } } }}
      >
        {visit ? (
          <StepMenuDetails visit={visit} viewerUserId={viewerUserId} />
        ) : null}
        {visit ? <Divider /> : null}
        {actions.map((action) => (
          <MenuItem
            key={action.key}
            disabled={action.disabled}
            onClick={() => {
              menu.onClose();
              action.onSelect();
            }}
            sx={{
              fontSize: 14,
              ...(action.disabledReason
                ? { "&.Mui-disabled": { opacity: 1 } }
                : {}),
            }}
          >
            {action.disabledReason ? (
              <ListItemText
                primary={action.label}
                secondary={action.disabledReason}
                slotProps={{
                  primary: { color: "text.disabled", sx: { fontSize: 14 } },
                }}
              />
            ) : (
              action.label
            )}
          </MenuItem>
        ))}
        <MenuItem
          onClick={() => {
            menu.onClose();
            copyLink();
          }}
          sx={{ fontSize: 14 }}
        >
          Copy link to this step
        </MenuItem>
        {visit ? (
          <MenuItem
            onClick={() => {
              menu.onClose();
              setRawOpen(true);
            }}
            sx={{ fontSize: 14 }}
          >
            View raw visit data (JSON)
          </MenuItem>
        ) : null}
      </Menu>
      {visit ? (
        <Dialog
          open={rawOpen}
          onClose={() => {
            setRawOpen(false);
          }}
          fullWidth
          maxWidth="md"
        >
          <DialogTitle>Raw visit data</DialogTitle>
          <DialogContent>
            <JsonBlock value={visit} />
          </DialogContent>
          <DialogActions>
            <Button
              onClick={() => {
                setRawOpen(false);
              }}
            >
              Close
            </Button>
          </DialogActions>
        </Dialog>
      ) : null}
      <Snackbar
        open={copied}
        autoHideDuration={3000}
        message="Link copied"
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        onClose={() => {
          setCopied(false);
        }}
      />
    </>
  );
}

function DetailLine({ children }: { children: ReactNode }) {
  return (
    <Typography variant="body2" color="text.secondary" sx={{ fontSize: 13 }}>
      {children}
    </Typography>
  );
}

function DetailHeading({ children }: { children: ReactNode }) {
  return (
    <Typography
      variant="caption"
      component="h3"
      sx={{ m: 0, color: "text.disabled", fontWeight: 600, letterSpacing: 0.3 }}
    >
      {children}
    </Typography>
  );
}

const failedTaskStatuses = new Set(["abandoned", "timeout", "failed"]);

/**
 * The visit's details as non-interactive rows of the menu. It mounts only
 * while the menu is open, so its member lookup costs nothing until then.
 */
function StepMenuDetails({
  visit,
  viewerUserId,
}: {
  visit: NodeVisitContract;
  viewerUserId: string | null;
}) {
  const { projectId } = useProjectRoute();
  const isMember = useIsProjectMember();
  const resolver = visit.resolvedByUserId;
  const { members } = useProjectMembers(
    projectId,
    isMember && resolver !== null && resolver !== viewerUserId,
  );
  const choices = useVisitRouteChoices(visit);
  const timing = visitTiming(visit);
  const branch = latestVisitTask(visit)?.workBranch ?? null;
  const routing = readVisitRouting(visit.routing);
  const resolverName =
    resolver === null
      ? null
      : resolver === viewerUserId
        ? "you"
        : (members.find((member) => member.userId === resolver)?.username ??
          "someone");

  return (
    <Box
      component="li"
      data-testid="step-menu-details"
      sx={{ listStyle: "none", px: 2, pt: 1, pb: 1.5 }}
    >
      <Stack spacing={1.5}>
        {visit.tasks.length > 0 ? (
          <Stack spacing={0.5}>
            <DetailHeading>Tasks</DetailHeading>
            {visit.tasks.map((visitTask) => (
              <Stack
                key={visitTask.taskId}
                direction="row"
                spacing={1.5}
                alignItems="baseline"
              >
                <Typography variant="body2" sx={{ fontSize: 13, minWidth: 64 }}>
                  Try {visitTask.attemptNumber}
                </Typography>
                <Typography
                  variant="body2"
                  sx={{ fontSize: 13 }}
                  color={
                    failedTaskStatuses.has(visitTask.status)
                      ? "error"
                      : "text.secondary"
                  }
                >
                  {capitalize(runStatusWord(visitTask.status))}
                </Typography>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ ml: "auto", fontFamily: "var(--font-mono)" }}
                >
                  {formatDateTime(visitTask.startedAt)}
                </Typography>
              </Stack>
            ))}
          </Stack>
        ) : null}
        <Stack spacing={0.25}>
          <DetailHeading>Details</DetailHeading>
          <DetailLine>
            Started {formatDateTime(timing?.startedAt ?? visit.createdAt)}
          </DetailLine>
          {visit.completedAt || timing?.completedAt ? (
            <DetailLine>
              Finished{" "}
              {formatDateTime(visit.completedAt ?? timing?.completedAt)}
            </DetailLine>
          ) : null}
          {branch ? (
            <DetailLine>
              Branch <code>{branch}</code>
            </DetailLine>
          ) : null}
          {visit.resolvedAt ? (
            <DetailLine>
              Resolved{resolverName ? ` by ${resolverName}` : ""} ·{" "}
              {formatDateTime(visit.resolvedAt)}
            </DetailLine>
          ) : null}
        </Stack>
        {visit.routing ? (
          <Stack spacing={0.25}>
            <DetailHeading>Routing</DetailHeading>
            <DetailLine>
              {routing === null
                ? "Routing record unreadable"
                : routing.taken === null
                  ? "No route was taken"
                  : routing.taken.length === 0
                    ? "No route matched, path ended"
                    : `Took ${describeRoutes(choices, routing.taken)}`}
            </DetailLine>
          </Stack>
        ) : null}
      </Stack>
    </Box>
  );
}
// Not an item: the menu's keyboard focus starts on the first action instead.
StepMenuDetails.muiSkipListHighlight = true;

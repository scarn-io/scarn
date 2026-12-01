"use client";

/**
 * The Task page below `lg`: one line above the transcript (back link, title,
 * status, the Transcript | Logs switch and "Details"), with Details opening
 * the sidebar's content in a bottom sheet.
 */

import CloseIcon from "@mui/icons-material/Close";
import {
  Box,
  Button,
  Drawer,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import { useState } from "react";
import { taskDisplayName } from "./task-display";
import { TaskStatusChip } from "./task-labels";
import {
  TaskBackLink,
  TaskSidebarContent,
  TaskViewSwitch,
  type TaskSidebarProps,
} from "./task-sidebar";

export function TaskSummaryBar(props: TaskSidebarProps) {
  const { data, view, onViewChange, hasTranscript } = props;
  const [open, setOpen] = useState(false);

  return (
    <Box
      data-testid="task-summary-bar"
      sx={{
        flexShrink: 0,
        borderBottom: 1,
        borderColor: "divider",
        px: { xs: 1.5, md: 3 },
        py: 1,
      }}
    >
      <Stack direction="row" spacing={1.5} alignItems="center">
        <Typography
          variant="h1"
          sx={{
            flex: 1,
            minWidth: 0,
            fontSize: "1rem",
            fontWeight: 600,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {taskDisplayName(data.task)}
        </Typography>
        <Box sx={{ display: { xs: "none", sm: "block" }, flexShrink: 0 }}>
          <TaskStatusChip status={data.task.status} />
        </Box>
        <Box sx={{ flexShrink: 0 }}>
          <TaskViewSwitch
            view={view}
            onViewChange={onViewChange}
            hasTranscript={hasTranscript}
            fullWidth={false}
          />
        </Box>
        <Button
          size="small"
          variant="outlined"
          sx={{ flexShrink: 0 }}
          onClick={() => {
            setOpen(true);
          }}
        >
          Details
        </Button>
      </Stack>
      <Drawer
        anchor="bottom"
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        slotProps={{
          paper: {
            sx: {
              maxHeight: "85vh",
              borderTopLeftRadius: 12,
              borderTopRightRadius: 12,
            },
          },
        }}
      >
        <Stack
          spacing={2}
          role="dialog"
          aria-label="Task details"
          sx={{ px: 3, pt: 1.5, pb: "max(24px, env(safe-area-inset-bottom))" }}
        >
          <Stack
            direction="row"
            alignItems="center"
            justifyContent="space-between"
          >
            <TaskBackLink />
            <IconButton
              aria-label="Close details"
              size="small"
              onClick={() => {
                setOpen(false);
              }}
            >
              <CloseIcon fontSize="small" />
            </IconButton>
          </Stack>
          <TaskSidebarContent {...props} showSwitch={false} />
        </Stack>
      </Drawer>
    </Box>
  );
}

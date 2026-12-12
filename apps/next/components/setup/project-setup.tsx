"use client";

/**
 * The onboarding page's body: what's done, what's being waited on, and the
 * one command to run next. It never mirrors the terminal. Once one of the
 * viewer's machines is online with an AI provider it sends them to the
 * pipeline builder.
 */

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Box, CircularProgress, Stack, Typography } from "@mui/material";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import { CopyableCommand } from "@/components/common/copyable-command";
import { useProjectPresence } from "@/components/machines/use-project-presence";
import {
  deriveSetupMilestones,
  setupBuilderPath,
  type SetupMilestone,
} from "./setup-milestones";

const POLL_MS = 3000;

export function ProjectSetup({
  projectId,
  username,
  projectSlug,
}: {
  projectId: string;
  username: string;
  projectSlug: string;
}) {
  const router = useRouter();
  const { status, presence } = useProjectPresence(projectId, {
    intervalMs: POLL_MS,
  });
  const { milestones, next, ready } = deriveSetupMilestones(status, presence);

  useEffect(() => {
    if (ready) router.replace(setupBuilderPath(username, projectSlug));
  }, [ready, router, username, projectSlug]);

  return (
    <Stack spacing={2.5} sx={{ maxWidth: 640 }}>
      {next ? (
        <Stack spacing={1}>
          <Typography variant="subtitle2">Run this next</Typography>
          <Box>
            <CopyableCommand command={next.command} />
          </Box>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {next.hint}
          </Typography>
        </Stack>
      ) : (
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          All set. Opening the pipeline builder…
        </Typography>
      )}
      <Box
        component="ul"
        aria-label="Setup progress"
        sx={{
          listStyle: "none",
          m: 0,
          p: 2,
          border: 1,
          borderColor: "divider",
          borderRadius: 1.5,
          display: "flex",
          flexDirection: "column",
          gap: 1.25,
        }}
      >
        {milestones.map((milestone) => (
          <MilestoneRow key={milestone.id} milestone={milestone} />
        ))}
      </Box>
    </Stack>
  );
}

function MilestoneRow({ milestone }: { milestone: SetupMilestone }) {
  const { state, label } = milestone;
  return (
    <Stack
      component="li"
      direction="row"
      spacing={1.25}
      data-state={state}
      sx={{ alignItems: "center" }}
    >
      {state === "done" ? (
        <CheckCircleIcon fontSize="small" color="success" aria-label="Done" />
      ) : state === "waiting" ? (
        <CircularProgress size={16} aria-label="Waiting" />
      ) : (
        <RadioButtonUncheckedIcon
          fontSize="small"
          sx={{ color: "text.disabled" }}
          aria-label="Not yet"
        />
      )}
      <Typography
        variant="body2"
        sx={{
          fontWeight: state === "waiting" ? 700 : 400,
          color: state === "pending" ? "text.secondary" : "text.primary",
        }}
      >
        {label}
      </Typography>
    </Stack>
  );
}

"use client";

/** The project root for members: the brand mark, a prompt and the New task composer, centred. */

import { Box, Stack, Typography } from "@mui/material";
import Image from "next/image";
import { NewTaskComposer } from "./new-task-composer";

export function NewTaskHome({ projectId }: { projectId: string }) {
  return (
    <Box
      sx={{
        minHeight: "70vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        pb: 6,
      }}
    >
      <Box sx={{ width: "100%", maxWidth: 680 }}>
        <Stack alignItems="center" spacing={1.5} sx={{ mb: 4 }}>
          <Image
            src="/brand-icon.svg"
            alt=""
            width={56}
            height={56}
            style={{ opacity: 0.7, borderRadius: "18%" }}
          />
          <Typography component="h1" sx={{ fontSize: 20, fontWeight: 600 }}>
            What should Scarn look into?
          </Typography>
        </Stack>
        <NewTaskComposer projectId={projectId} autoFocus />
      </Box>
    </Box>
  );
}

"use client";

/**
 * The Runs list's header: the scope's title, an optional subtitle, and for
 * members a **＋ New task** link to the project root, where the New task
 * composer lives.
 */

import { Box, Button, Stack, Typography } from "@mui/material";
import Link from "next/link";
import {
  useIsProjectMember,
  useProjectPath,
} from "@/components/project-route-context";

export function RunsHeader({
  title,
  subtitle,
}: {
  title: string;
  subtitle?: string | undefined;
}) {
  const isMember = useIsProjectMember();
  const projectPath = useProjectPath();
  return (
    <Stack
      direction="row"
      alignItems="center"
      spacing={2}
      sx={{ mb: subtitle ? 2.5 : 2 }}
    >
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography
          component="h1"
          sx={{ fontSize: 22, fontWeight: 600 }}
          noWrap
        >
          {title}
        </Typography>
        {subtitle ? (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {subtitle}
          </Typography>
        ) : null}
      </Box>
      {isMember ? (
        <Button
          component={Link}
          href={projectPath()}
          variant="contained"
          size="small"
        >
          ＋ New task
        </Button>
      ) : null}
    </Stack>
  );
}

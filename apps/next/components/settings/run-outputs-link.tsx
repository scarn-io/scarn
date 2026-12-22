"use client";

import { Link, Typography } from "@mui/material";
import NextLink from "next/link";

/** Points Settings → Storage at the run outputs browsable in Files. */
export function RunOutputsLink({ filesHref }: { filesHref: string }) {
  return (
    <Typography variant="body2" color="text.secondary">
      Files your runs produced are in{" "}
      <Link component={NextLink} href={`${filesHref}?path=/runs`}>
        Files
      </Link>
      .
    </Typography>
  );
}

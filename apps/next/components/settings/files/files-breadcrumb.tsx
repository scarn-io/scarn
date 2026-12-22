"use client";

import NextLink from "next/link";
import { Breadcrumbs, Link, Typography } from "@mui/material";
import type { FilesCrumb } from "./files-crumbs";

/**
 * The current folder's path, `Files › runs › nightly-e2e`: each folder above
 * it is a link, the current one is plain text.
 */
export function FilesBreadcrumb({
  crumbs,
  hrefOf,
}: {
  crumbs: FilesCrumb[];
  hrefOf: (crumb: FilesCrumb) => string;
}) {
  return (
    <Breadcrumbs
      aria-label="Folder"
      separator="›"
      sx={{ "& .MuiBreadcrumbs-ol": { flexWrap: "wrap" } }}
    >
      {crumbs.map((crumb, index) =>
        index === crumbs.length - 1 ? (
          <Typography
            key={index}
            variant="body1"
            aria-current="page"
            sx={{ fontWeight: 600, wordBreak: "break-word" }}
          >
            {crumb.label}
          </Typography>
        ) : (
          <Link
            key={index}
            component={NextLink}
            href={hrefOf(crumb)}
            underline="hover"
            color="text.secondary"
            sx={{ wordBreak: "break-word" }}
          >
            {crumb.label}
          </Link>
        ),
      )}
    </Breadcrumbs>
  );
}

"use client";

/**
 * Decision 18's 409 above the composer: who holds the full concurrency
 * group, each linking to its Task, where the group is, and when to try
 * again. "Grilling is running and Plan is waiting in plan on SCARN-88. Try
 * again when one of them ends."
 */

import { Alert, Box, Link as MuiLink } from "@mui/material";
import Link from "next/link";
import { Fragment } from "react";
import { useProjectPath } from "@/components/project-route-context";
import {
  groupFullAdvice,
  groupPlace,
  holderLabel,
  type GroupFull,
} from "./concurrency-group-full";

export function GroupFullNotice({
  full,
  workItemLabel,
  onClose,
}: {
  full: GroupFull;
  /** The work item a work-item-scoped group is keyed by, e.g. `SCARN-88`. */
  workItemLabel: string | null;
  onClose: () => void;
}) {
  const projectPath = useProjectPath();
  const place = (
    <Box component="em" sx={{ fontStyle: "italic" }}>
      {groupPlace(full.group, workItemLabel)}
    </Box>
  );
  const { holders } = full;
  return (
    <Alert
      severity="warning"
      variant="outlined"
      onClose={onClose}
      data-testid="group-full-notice"
      sx={{ mb: 1 }}
    >
      {holders.length === 0 ? (
        <>{place} is full. Try again when a Task in it ends.</>
      ) : (
        <>
          {holders.map((holder, index) => (
            <Fragment key={holder.taskId}>
              {index === 0
                ? null
                : index === holders.length - 1
                  ? " and "
                  : ", "}
              <MuiLink
                component={Link}
                href={projectPath(...holder.href.split("/"))}
                underline="hover"
              >
                {holderLabel(holder)}
              </MuiLink>
              {` is ${holder.state}`}
            </Fragment>
          ))}
          {" in "}
          {place}. {groupFullAdvice(holders)}
        </>
      )}
    </Alert>
  );
}

"use client";

/** Pieces of the Slack setup checklist (decision 8 of `docs/plans/slack-integration.md`). */
import type { ReactNode } from "react";
import NextLink from "next/link";
import { Alert, Chip, Link, Stack, Typography } from "@mui/material";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import type { SlackMentionAutomationContract } from "@scarn/core/integrations/project-integration/contracts/slack-integration-contracts";
import { useProjectPath } from "@/components/project-route-context";

export const SLACK_INVITE_COMMAND = "/invite @scarn";
export const SLACK_TRY_IT_MESSAGE = "@scarn what does this repo do?";

export const SLACK_GUIDE_URL = "https://scarn-io.github.io/scarn/how-to/slack/";

/**
 * The automations whose `integrations.slack.mention` rule handles mentions,
 * each linking to the Pipelines page, with who can start them (ADR 0042).
 */
export function SlackHandlingAutomations({
  automations,
}: {
  automations: readonly SlackMentionAutomationContract[];
}) {
  const buildPath = useProjectPath();
  if (automations.length === 0) {
    return (
      <Typography
        variant="caption"
        color="text.secondary"
        data-testid="slack-handling-empty"
      >
        No automation handles mentions yet. Add one with an{" "}
        <code>integrations.slack.mention</code> rule to your project&apos;s
        automations.{" "}
        <Link href={SLACK_GUIDE_URL} target="_blank" rel="noopener noreferrer">
          How to set it up
        </Link>
      </Typography>
    );
  }
  return (
    <Stack spacing={1} data-testid="slack-handling-automations">
      <Typography variant="caption" color="text.secondary">
        Handled by
      </Typography>
      {automations.map((automation) => (
        <Stack
          key={automation.id}
          direction="row"
          spacing={1}
          alignItems="center"
          data-testid="slack-handling-automation"
        >
          <Link
            component={NextLink}
            href={buildPath("pipelines")}
            variant="body2"
            underline="hover"
          >
            {automation.title ?? automation.key}
          </Link>
          {automation.enabled ? null : <Chip size="small" label="Disabled" />}
        </Stack>
      ))}
      <Alert severity="warning" data-testid="slack-handling-warning">
        Anyone who can mention @scarn in the workspace can start these
        automations&apos; pipelines, unless a rule&apos;s <code>when</code>{" "}
        filters channels. What a run can do depends on its steps&apos; repo
        access and grants.
      </Alert>
    </Stack>
  );
}

export function ChecklistStep({
  index,
  title,
  done,
  children,
}: {
  index: number;
  title: string;
  done: boolean;
  children?: ReactNode;
}) {
  return (
    <Stack
      direction="row"
      spacing={1.5}
      alignItems="flex-start"
      data-testid={`slack-step-${String(index)}`}
      data-done={done ? "true" : "false"}
    >
      {done ? (
        <CheckCircleIcon
          fontSize="small"
          color="success"
          titleAccess="Done"
          sx={{ mt: 0.25 }}
        />
      ) : (
        <RadioButtonUncheckedIcon
          fontSize="small"
          color="disabled"
          titleAccess="Not done"
          sx={{ mt: 0.25 }}
        />
      )}
      <Stack spacing={1} sx={{ minWidth: 0, flex: 1 }}>
        <Typography variant="body2" fontWeight={600}>
          {`${String(index)}. ${title}`}
        </Typography>
        {children}
      </Stack>
    </Stack>
  );
}

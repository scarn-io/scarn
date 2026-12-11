"use client";

/** Pieces of the Slack setup checklist (decision 8 of `docs/plans/slack-integration.md`). */
import type { ReactNode } from "react";
import NextLink from "next/link";
import { Alert, Button, Chip, Link, Stack, Typography } from "@mui/material";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import type { SlackProjectIntegrationContract } from "@scarn/core/integrations/project-integration/contracts/project-integration-contracts";
import type {
  SlackChannelJoin,
  SlackMentionAutomationContract,
} from "@scarn/core/integrations/project-integration/contracts/slack-integration-contracts";
import {
  apiErrorCode,
  apiErrorMeta,
  parseApiError,
} from "@/app/_lib/api-error";
import { CopyableCommand } from "@/components/common/copyable-command";
import { useProjectPath } from "@/components/project-route-context";

type SlackChannel = SlackProjectIntegrationContract["channels"][number];

export const SLACK_INVITE_COMMAND = "/invite @scarn";
export const SLACK_TRY_IT_MESSAGE = "@scarn what does this repo do?";

export const slackChannelLabel = (channel: {
  name: string;
  isPrivate: boolean | null;
}) => `${channel.isPrivate === true ? "🔒 " : "#"}${channel.name}`;

export const CHANNELS_FALLBACK = "Couldn't save the channels. Try again.";

export const SLACK_GUIDE_URL = "https://scarn-io.github.io/scarn/how-to/slack/";

/**
 * The automations whose `slack.mention` rule handles mentions, each linking
 * to the Pipelines page, with who can start them (decision 18 of
 * `docs/plans/slack-mention-pipelines.md`) and, when more than one is
 * enabled, which one wins (decision 20).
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
        No automation handles mentions yet. Add one with a{" "}
        <code>slack.mention</code> rule to your project&apos;s automations.{" "}
        <Link href={SLACK_GUIDE_URL} target="_blank" rel="noopener noreferrer">
          How to set it up
        </Link>
      </Typography>
    );
  }
  const enabled = automations.filter((automation) => automation.enabled);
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
      {enabled.length > 1 ? (
        <Typography
          variant="caption"
          color="text.secondary"
          data-testid="slack-handling-overlap"
        >
          More than one is enabled: the first matching rule (by automation key,
          then rule order) starts a run.
        </Typography>
      ) : null}
      <Alert severity="warning" data-testid="slack-handling-warning">
        Anyone in a chosen channel can start these automations&apos; pipelines.
        What a run can do depends on its steps&apos; repo access and grants.
      </Alert>
    </Stack>
  );
}

/** The message for a failed `PATCH .../slack`, naming the other project when the API does. */
export const channelSaveError = (
  // eslint-disable-next-line local/no-unknown-parameter-type
  error: unknown,
  channelName: (channelId: string) => string,
): string => {
  if (apiErrorCode(error) !== "SLACK_CHANNEL_ALREADY_MAPPED") {
    return parseApiError(error, CHANNELS_FALLBACK);
  }
  const meta = apiErrorMeta(error);
  const channelId =
    typeof meta?.["channelId"] === "string" ? meta["channelId"] : null;
  const project = meta?.["project"];
  const projectName =
    project !== null &&
    typeof project === "object" &&
    typeof (project as { name?: unknown }).name === "string"
      ? (project as { name: string }).name
      : null;
  const channel = channelId ? channelName(channelId) : "That channel";
  return projectName
    ? `${channel} is already connected to ${projectName}. A channel can serve one project.`
    : `${channel} is already connected to another project. A channel can serve one project.`;
};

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

export function ChannelSetupRow({
  channel,
  join,
  canEdit,
  busy,
  onAdd,
}: {
  channel: SlackChannel;
  join: SlackChannelJoin | undefined;
  canEdit: boolean;
  busy: boolean;
  onAdd: () => void;
}) {
  const label = slackChannelLabel(channel);
  if (channel.isMember === true) {
    return (
      <Stack direction="row" spacing={1} alignItems="center">
        <Typography variant="body2">{label}</Typography>
        <Chip size="small" color="success" label="@scarn added" />
      </Stack>
    );
  }
  const failed = join !== undefined && !join.joined;
  const canJoin =
    channel.isPrivate === false && channel.isArchived !== true && !failed;
  return (
    <Stack spacing={0.75}>
      <Stack
        direction="row"
        spacing={1}
        alignItems="center"
        flexWrap="wrap"
        useFlexGap
      >
        <Typography variant="body2">{label}</Typography>
        {canJoin && canEdit ? (
          <Button
            size="small"
            variant="outlined"
            onClick={onAdd}
            loading={busy}
          >
            Add @scarn
          </Button>
        ) : (
          <CopyableCommand command={SLACK_INVITE_COMMAND} />
        )}
      </Stack>
      {failed ? (
        <Typography variant="caption" color="text.secondary">
          {`Slack couldn't add @scarn (${join.reason ?? "unknown reason"}). Run ${SLACK_INVITE_COMMAND} in the channel instead.`}
        </Typography>
      ) : channel.isArchived === true ? (
        <Typography variant="caption" color="text.secondary">
          This channel is archived.
        </Typography>
      ) : channel.isPrivate === true ? (
        <Typography variant="caption" color="text.secondary">
          @scarn can&apos;t join private channels on its own. Run the command in
          the channel.
        </Typography>
      ) : null}
    </Stack>
  );
}

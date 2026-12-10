"use client";

/** Pieces of the Slack setup checklist (decision 8 of `docs/plans/slack-integration.md`). */
import type { ReactNode } from "react";
import { Button, Chip, Stack, Typography } from "@mui/material";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import type { SlackProjectIntegrationContract } from "@scarn/core/integrations/project-integration/contracts/project-integration-contracts";
import type { SlackChannelJoin } from "@scarn/core/integrations/project-integration/contracts/slack-integration-contracts";
import {
  apiErrorCode,
  apiErrorMeta,
  parseApiError,
} from "@/app/_lib/api-error";
import { CopyableCommand } from "@/components/common/copyable-command";

type SlackChannel = SlackProjectIntegrationContract["channels"][number];

export const SLACK_INVITE_COMMAND = "/invite @scarn";
export const SLACK_TRY_IT_MESSAGE = "@scarn what does this repo do?";

export const slackChannelLabel = (channel: {
  name: string;
  isPrivate: boolean | null;
}) => `${channel.isPrivate === true ? "🔒 " : "#"}${channel.name}`;

export const CHANNELS_FALLBACK = "Couldn't save the channels. Try again.";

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

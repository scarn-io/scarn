"use client";

import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Card,
  CardContent,
  Chip,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import DeleteIcon from "@mui/icons-material/Delete";
import type { SlackProjectIntegrationContract } from "@scarn/core/integrations/project-integration/contracts/project-integration-contracts";
import type {
  SlackChannelJoin,
  SlackMentionAutomationContract,
} from "@scarn/core/integrations/project-integration/contracts/slack-integration-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { CopyableCommand } from "@/components/common/copyable-command";
import { useHasProjectPermission } from "@/components/project-route-context";
import {
  SlackChannelPickerDialog,
  type SlackChannelChoice,
} from "./slack-channel-picker-dialog";
import {
  CHANNELS_FALLBACK,
  ChannelSetupRow,
  ChecklistStep,
  channelSaveError,
  SLACK_TRY_IT_MESSAGE,
  SlackHandlingAutomations,
  slackChannelLabel,
} from "./slack-setup-checklist";

/**
 * A Slack integration on the project's settings page: the setup checklist
 * (decision 8 of `docs/plans/slack-integration.md`) read from the live
 * detail route, the channel picker, and the automations that handle
 * mentions (decisions 18 and 20 of `docs/plans/slack-mention-pipelines.md`).
 * No sync controls: Slack pushes mentions to Scarn.
 */
export function ProjectSlackIntegrationCard({
  projectId,
  initialIntegration,
  disabled,
  onRemove,
}: {
  projectId: string;
  initialIntegration: SlackProjectIntegrationContract;
  disabled: boolean;
  onRemove: () => void;
}) {
  const canEdit = useHasProjectPermission("integrations:write");
  const [integration, setIntegration] = useState(initialIntegration);
  const [handling, setHandling] = useState<
    SlackMentionAutomationContract[] | null
  >(null);
  const [joins, setJoins] = useState<SlackChannelJoin[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [savingChannels, setSavingChannels] = useState(false);
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [channelError, setChannelError] = useState<string | null>(null);
  const integrationId = integration.id;

  const item = () =>
    getBrowserScarnApiClient()
      .api.projects({ projectId })
      .integrations({ integrationId }).slack;

  useEffect(() => {
    let cancelled = false;
    void item()
      .get()
      .then(({ data }) => {
        if (!cancelled && data) {
          setIntegration(data.integration);
          setHandling(data.handlingAutomations);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [projectId, integrationId]);

  const channelName = (channelId: string) => {
    const known = integration.channels.find(
      (channel) => channel.channelId === channelId,
    );
    return known ? `#${known.name}` : channelId;
  };

  const saveChannels = (
    channels: SlackChannelChoice[],
    onDone?: () => void,
  ): Promise<void> => {
    setChannelError(null);
    return item()
      .patch({ channels })
      .then(({ data, error }) => {
        if (error) {
          setChannelError(channelSaveError(error, channelName));
          return;
        }
        setIntegration(data.integration);
        setHandling(data.handlingAutomations);
        setJoins((current) => [
          ...current.filter(
            (entry) =>
              !data.joins.some((next) => next.channelId === entry.channelId),
          ),
          ...data.joins,
        ]);
        onDone?.();
      })
      .catch(() => {
        setChannelError(CHANNELS_FALLBACK);
      });
  };

  const handlePickerSave = (channels: SlackChannelChoice[]) => {
    setSavingChannels(true);
    void saveChannels(channels, () => {
      setPickerOpen(false);
    }).finally(() => {
      setSavingChannels(false);
    });
  };

  const handleAddToChannel = (channelId: string) => {
    setJoiningId(channelId);
    void saveChannels(
      integration.channels.map((channel) =>
        channel.channelId === channelId
          ? { channelId, join: true }
          : { channelId: channel.channelId },
      ),
    ).finally(() => {
      setJoiningId(null);
    });
  };

  const { setup } = integration;
  const handlesMentions =
    handling?.some((automation) => automation.enabled) === true;

  return (
    <Card variant="outlined">
      <CardContent>
        <Stack spacing={2.5}>
          <Stack
            direction="row"
            spacing={2}
            justifyContent="space-between"
            alignItems="flex-start"
          >
            <Stack spacing={0.5}>
              <Stack direction="row" spacing={1} alignItems="center">
                <Typography variant="subtitle1">
                  {`Slack — ${integration.teamName ?? integration.teamId}`}
                </Typography>
                <Chip
                  size="small"
                  color={
                    integration.status === "active"
                      ? "success"
                      : integration.status === "error"
                        ? "error"
                        : "default"
                  }
                  label={integration.status}
                />
              </Stack>
              <Typography variant="caption" color="text.secondary">
                Mention @scarn in a chosen channel to start an automation&apos;s
                pipeline.
              </Typography>
              {integration.lastError ? (
                <Typography variant="caption" color="error">
                  {integration.lastError}
                </Typography>
              ) : null}
            </Stack>
            <IconButton
              aria-label="Remove integration"
              color="error"
              onClick={onRemove}
              disabled={disabled || !canEdit}
            >
              <DeleteIcon />
            </IconButton>
          </Stack>

          <Stack spacing={1.5}>
            <Typography variant="subtitle2">Set up</Typography>
            {channelError && !pickerOpen ? (
              <Alert severity="error">{channelError}</Alert>
            ) : null}
            <ChecklistStep
              index={1}
              title="Add to Slack"
              done={setup.installed}
            >
              <Typography variant="caption" color="text.secondary">
                {setup.installed
                  ? `Scarn is installed in ${integration.teamName ?? "the workspace"}.`
                  : "Add Scarn to the workspace again."}
              </Typography>
            </ChecklistStep>
            <ChecklistStep
              index={2}
              title="Choose channels"
              done={setup.channelsChosen}
            >
              <Stack
                direction="row"
                spacing={0.5}
                alignItems="center"
                flexWrap="wrap"
                useFlexGap
              >
                {integration.channels.map((channel) => (
                  <Chip
                    key={channel.channelId}
                    size="small"
                    variant="outlined"
                    label={slackChannelLabel(channel)}
                  />
                ))}
                {canEdit ? (
                  <Button
                    size="small"
                    onClick={() => {
                      setChannelError(null);
                      setPickerOpen(true);
                    }}
                    disabled={disabled}
                  >
                    {setup.channelsChosen
                      ? "Change channels"
                      : "Choose channels"}
                  </Button>
                ) : null}
              </Stack>
            </ChecklistStep>
            <ChecklistStep
              index={3}
              title="Add @scarn to each channel"
              done={setup.botInChannels === true}
            >
              {integration.channels.length === 0 ? (
                <Typography variant="caption" color="text.secondary">
                  Choose a channel first.
                </Typography>
              ) : (
                integration.channels.map((channel) => (
                  <ChannelSetupRow
                    key={channel.channelId}
                    channel={channel}
                    join={joins.find(
                      (entry) => entry.channelId === channel.channelId,
                    )}
                    canEdit={canEdit}
                    busy={joiningId === channel.channelId}
                    onAdd={() => {
                      handleAddToChannel(channel.channelId);
                    }}
                  />
                ))
              )}
            </ChecklistStep>
            <ChecklistStep
              index={4}
              title="Handle mentions: enable an automation with a slack.mention rule"
              done={handlesMentions}
            >
              {handling === null ? null : (
                <SlackHandlingAutomations automations={handling} />
              )}
            </ChecklistStep>
            <ChecklistStep
              index={5}
              title="Try it"
              done={setup.firstMentionAccepted === true}
            >
              <Typography variant="caption" color="text.secondary">
                Post this in a chosen channel:
              </Typography>
              <div>
                <CopyableCommand command={SLACK_TRY_IT_MESSAGE} />
              </div>
            </ChecklistStep>
          </Stack>
        </Stack>
      </CardContent>
      {pickerOpen ? (
        <SlackChannelPickerDialog
          open={pickerOpen}
          projectId={projectId}
          integrationId={integrationId}
          chosen={integration.channels.map((channel) => channel.channelId)}
          saving={savingChannels}
          error={channelError}
          onClose={() => {
            setPickerOpen(false);
          }}
          onSave={handlePickerSave}
        />
      ) : null}
    </Card>
  );
}

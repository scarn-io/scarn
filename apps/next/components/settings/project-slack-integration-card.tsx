"use client";

import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Card,
  CardContent,
  Chip,
  Divider,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import DeleteIcon from "@mui/icons-material/Delete";
import type { ProjectChatDefaults } from "@scarn/core/conversations/chat-config/contracts/chat-defaults-contracts";
import type { SlackProjectIntegrationContract } from "@scarn/core/integrations/project-integration/contracts/project-integration-contracts";
import type { SlackChannelJoin } from "@scarn/core/integrations/project-integration/contracts/slack-integration-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { parseApiError } from "@/app/_lib/api-error";
import { CopyableCommand } from "@/components/common/copyable-command";
import { useHasProjectPermission } from "@/components/project-route-context";
import { useProjectEnvironments } from "@/components/tasks/use-project-environments";
import { ChatConfigFormSections } from "./chat-config-form-sections";
import { chatDefaultsFormError } from "./project-chat-defaults-form";
import {
  SlackChannelPickerDialog,
  type SlackChannelChoice,
} from "./slack-channel-picker-dialog";
import {
  SLACK_GIT_PUSH_WARNING,
  setFieldInherited,
  toSlackSettingsForm,
  toSlackSettingsLayer,
  type SlackSettingsForm,
} from "./slack-settings-form";
import {
  CHANNELS_FALLBACK,
  ChannelSetupRow,
  ChecklistStep,
  channelSaveError,
  SLACK_TRY_IT_MESSAGE,
  slackChannelLabel,
} from "./slack-setup-checklist";
import { useChatConcurrencyGroups } from "./use-chat-concurrency-groups";

type ChatConfig = ProjectChatDefaults["effective"];

const SETTINGS_FALLBACK = "Couldn't save the Slack settings. Try again.";

/**
 * A Slack integration on the project's settings page: the setup checklist
 * (decision 8 of `docs/plans/slack-integration.md`) read from the live
 * detail route, the channel picker, and the chat config @scarn starts new
 * threads with. No sync controls: Slack pushes mentions to Scarn.
 */
export function ProjectSlackIntegrationCard({
  projectId,
  initialIntegration,
  projectChatConfig,
  disabled,
  onRemove,
}: {
  projectId: string;
  initialIntegration: SlackProjectIntegrationContract;
  /** The project's chat defaults, resolved: what "Use project default" shows. */
  projectChatConfig: ChatConfig;
  disabled: boolean;
  onRemove: () => void;
}) {
  const canEdit = useHasProjectPermission("integrations:write");
  const environments = useProjectEnvironments(projectId);
  const groups = useChatConcurrencyGroups(projectId);
  const [integration, setIntegration] = useState(initialIntegration);
  const [joins, setJoins] = useState<SlackChannelJoin[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [savingChannels, setSavingChannels] = useState(false);
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [channelError, setChannelError] = useState<string | null>(null);
  const [settings, setSettings] = useState<SlackSettingsForm>(() =>
    toSlackSettingsForm(initialIntegration.settings, projectChatConfig),
  );
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsSaved, setSettingsSaved] = useState(false);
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
        if (!cancelled && data) setIntegration(data.integration);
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

  const updateSettings = (next: SlackSettingsForm) => {
    setSettingsSaved(false);
    setSettings(next);
  };

  const saveSettings = () => {
    const formError = chatDefaultsFormError(settings.form);
    if (formError) {
      setSettingsError(formError);
      return;
    }
    setSettingsError(null);
    setSettingsSaved(false);
    setSavingSettings(true);
    void item()
      .patch({ settings: toSlackSettingsLayer(settings) })
      .then(({ data, error }) => {
        if (error) {
          setSettingsError(parseApiError(error, SETTINGS_FALLBACK));
          return;
        }
        setIntegration(data.integration);
        setSettings(
          toSlackSettingsForm(data.integration.settings, projectChatConfig),
        );
        setSettingsSaved(true);
      })
      .catch(() => {
        setSettingsError(SETTINGS_FALLBACK);
      })
      .finally(() => {
        setSavingSettings(false);
      });
  };

  const { setup } = integration;
  const settingsDisabled = !canEdit || savingSettings;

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
                Mention @scarn in a chosen channel to start a chat about this
                repo.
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

          <Divider />

          <Stack spacing={2}>
            <Stack spacing={0.5}>
              <Typography variant="subtitle2">Chat settings</Typography>
              <Typography variant="body2" color="text.secondary">
                What @scarn starts each new Slack thread with. Each setting uses
                the project&apos;s chat defaults or its own value. Changes apply
                to new threads only.
              </Typography>
            </Stack>
            {settingsSaved ? (
              <Alert severity="success">Saved the Slack settings.</Alert>
            ) : null}
            {settingsError ? (
              <Alert severity="error">{settingsError}</Alert>
            ) : null}
            <ChatConfigFormSections
              form={settings.form}
              update={(patch) => {
                updateSettings({
                  ...settings,
                  form: { ...settings.form, ...patch },
                });
              }}
              disabled={settingsDisabled}
              environments={environments}
              groups={groups}
              agentCanPushWarning={SLACK_GIT_PUSH_WARNING}
              inheritFor={(field) => ({
                inherited: !settings.own[field],
                onChange: (inherited) => {
                  updateSettings(
                    setFieldInherited(
                      settings,
                      field,
                      inherited,
                      projectChatConfig,
                    ),
                  );
                },
              })}
            />
            {canEdit ? (
              <Stack direction="row" justifyContent="flex-end">
                <Button
                  variant="contained"
                  disabled={savingSettings}
                  onClick={saveSettings}
                >
                  {savingSettings ? "Saving…" : "Save Slack settings"}
                </Button>
              </Stack>
            ) : null}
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

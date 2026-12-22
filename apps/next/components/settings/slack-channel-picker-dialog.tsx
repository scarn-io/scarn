"use client";

import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Stack,
  Typography,
} from "@mui/material";
import type { SlackChannelOption } from "@scarn/core/integrations/project-integration/contracts/slack-integration-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { parseApiError } from "@/app/_lib/api-error";
import { slackChannelLabel } from "./slack-setup-checklist";

export type SlackChannelChoice = { channelId: string; join?: boolean };

const LOAD_FALLBACK = "Couldn't load the Slack channels. Try again.";

/**
 * Step 2 of the Slack setup checklist: picks the channels @scarn listens in
 * from `GET .../integrations/slack/channels`. Choosing a public channel the
 * bot isn't in offers to add @scarn to it at once (`join: true`).
 */
export function SlackChannelPickerDialog({
  open,
  projectId,
  integrationId,
  chosen,
  saving,
  error,
  onClose,
  onSave,
  inline = false,
}: {
  open: boolean;
  projectId: string;
  integrationId: string;
  /** The channel ids the integration listens in now. */
  chosen: readonly string[];
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (channels: SlackChannelChoice[]) => void;
  inline?: boolean;
}) {
  const [options, setOptions] = useState<SlackChannelOption[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([...chosen]);
  const [joinNow, setJoinNow] = useState(true);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setSelected([...chosen]);
    setOptions(null);
    setLoadError(null);
    void getBrowserScarnApiClient()
      .api.projects({ projectId })
      .integrations.slack.channels.get({ query: { integrationId } })
      .then(({ data, error: apiError }) => {
        if (cancelled) return;
        if (apiError) {
          setLoadError(parseApiError(apiError, LOAD_FALLBACK));
          return;
        }
        setOptions(data.channels);
      })
      .catch(() => {
        if (!cancelled) setLoadError(LOAD_FALLBACK);
      });
    return () => {
      cancelled = true;
    };
  }, [open, projectId, integrationId]);

  const toggle = (channelId: string) => {
    setSelected((current) =>
      current.includes(channelId)
        ? current.filter((id) => id !== channelId)
        : [...current, channelId],
    );
  };

  const joinable = (options ?? []).filter(
    (option) =>
      selected.includes(option.channelId) &&
      !chosen.includes(option.channelId) &&
      !option.isPrivate &&
      !option.isMember,
  );
  const joinableIds = new Set(joinable.map((option) => option.channelId));

  const save = () => {
    onSave(
      selected.map((channelId) =>
        joinNow && joinableIds.has(channelId)
          ? { channelId, join: true }
          : { channelId },
      ),
    );
  };

  const content = (
    <>
      <DialogTitle>Choose Slack channels</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            @scarn answers mentions in these channels. Private channels show up
            once someone invites @scarn to them.
          </Typography>
          {error ? <Alert severity="error">{error}</Alert> : null}
          {loadError ? <Alert severity="error">{loadError}</Alert> : null}
          {options === null && loadError === null ? (
            <Stack alignItems="center" sx={{ py: 2 }}>
              <CircularProgress size={24} aria-label="Loading channels" />
            </Stack>
          ) : null}
          {options !== null && options.length === 0 ? (
            <Typography variant="body2">
              No channels to choose from yet.
            </Typography>
          ) : null}
          {options !== null && options.length > 0 ? (
            <List dense disablePadding>
              {options.map((option) => {
                const taken =
                  option.mappedElsewhere && !chosen.includes(option.channelId);
                return (
                  <ListItem key={option.channelId} disablePadding>
                    <ListItemButton
                      disabled={saving || taken}
                      onClick={() => {
                        toggle(option.channelId);
                      }}
                    >
                      <ListItemIcon sx={{ minWidth: 36 }}>
                        <Checkbox
                          edge="start"
                          size="small"
                          tabIndex={-1}
                          disableRipple
                          checked={selected.includes(option.channelId)}
                          slotProps={{
                            input: { "aria-label": slackChannelLabel(option) },
                          }}
                        />
                      </ListItemIcon>
                      <ListItemText
                        primary={slackChannelLabel(option)}
                        secondary={
                          taken
                            ? "Another project listens here"
                            : option.isMember
                              ? "@scarn is in this channel"
                              : null
                        }
                      />
                    </ListItemButton>
                  </ListItem>
                );
              })}
            </List>
          ) : null}
          {joinable.length > 0 ? (
            <FormControlLabel
              control={
                <Checkbox
                  size="small"
                  checked={joinNow}
                  disabled={saving}
                  onChange={(event) => {
                    setJoinNow(event.target.checked);
                  }}
                />
              }
              label={`Add @scarn to ${joinable.map(slackChannelLabel).join(", ")} now`}
            />
          ) : null}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={save}
          disabled={saving || options === null}
        >
          {saving ? "Saving…" : "Save channels"}
        </Button>
      </DialogActions>
    </>
  );
  return inline ? (
    <Stack role="region" aria-label="Choose Slack channels">
      {content}
    </Stack>
  ) : (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      {content}
    </Dialog>
  );
}

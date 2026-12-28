"use client";

import { useEffect, useState } from "react";
import { Alert, Chip, Stack, Typography } from "@mui/material";
import type { SlackProjectIntegrationContract } from "@scarn/core/integrations/project-integration/contracts/project-integration-contracts";
import type { SlackMentionAutomationContract } from "@scarn/core/integrations/project-integration/contracts/slack-integration-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { CopyableCommand } from "@/components/common/copyable-command";
import {
  ChecklistStep,
  SLACK_INVITE_COMMAND,
  SLACK_TRY_IT_MESSAGE,
  SlackHandlingAutomations,
} from "./slack-setup-checklist";

/**
 * Slack integration details in the Connections dialog: the linked
 * workspace and the setup checklist (decision 8 of
 * `docs/plans/slack-integration.md`, ADR 0042) read from the live detail
 * route, with the automations that handle mentions. No sync controls:
 * Slack pushes mentions to Scarn.
 */
export function SlackIntegrationDetails({
  projectId,
  initialIntegration,
}: {
  projectId: string;
  initialIntegration: SlackProjectIntegrationContract;
}) {
  const [integration, setIntegration] = useState(initialIntegration);
  const [handling, setHandling] = useState<
    SlackMentionAutomationContract[] | null
  >(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const integrationId = integration.id;

  useEffect(() => {
    let cancelled = false;
    void getBrowserScarnApiClient()
      .api.projects({ projectId })
      .integrations({ integrationId })
      .slack.get()
      .then(({ data, error }) => {
        if (!cancelled && error) setLoadError("Couldn't load Slack setup.");
        if (!cancelled && data) {
          setIntegration(data.integration);
          setHandling(data.handlingAutomations);
        }
      })
      .catch(() => {
        if (!cancelled) setLoadError("Couldn't load Slack setup.");
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, integrationId]);

  const { setup } = integration;
  const handlesMentions =
    handling?.some((automation) => automation.enabled) === true;

  return (
    <Stack spacing={2.5}>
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
          Mention @scarn in a channel it&apos;s in to start the automations
          whose rules match.
        </Typography>
        {integration.lastError ? (
          <Typography variant="caption" color="error">
            {integration.lastError}
          </Typography>
        ) : null}
      </Stack>

      <Stack spacing={1.5}>
        <Typography variant="subtitle2">Set up</Typography>
        {loadError ? <Alert severity="error">{loadError}</Alert> : null}
        <ChecklistStep
          index={1}
          title="Link the workspace"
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
          title="Invite @scarn to channels"
          done={setup.firstMentionAccepted === true}
        >
          <Typography variant="caption" color="text.secondary">
            Run this in each channel where people should mention @scarn:
          </Typography>
          <div>
            <CopyableCommand command={SLACK_INVITE_COMMAND} />
          </div>
        </ChecklistStep>
        <ChecklistStep
          index={3}
          title="Publish an automation with an integrations.slack.mention rule"
          done={handlesMentions}
        >
          <Typography variant="caption" color="text.secondary">
            To answer only in some channels, filter by channel ID in the
            rule&apos;s <code>when</code>, for example on{" "}
            <code>event.slack.channelId</code>.
          </Typography>
          {handling === null ? null : (
            <SlackHandlingAutomations automations={handling} />
          )}
        </ChecklistStep>
        <ChecklistStep
          index={4}
          title="Try it"
          done={setup.firstMentionAccepted === true}
        >
          <Typography variant="caption" color="text.secondary">
            Post this in a channel @scarn is in:
          </Typography>
          <div>
            <CopyableCommand command={SLACK_TRY_IT_MESSAGE} />
          </div>
        </ChecklistStep>
      </Stack>
    </Stack>
  );
}

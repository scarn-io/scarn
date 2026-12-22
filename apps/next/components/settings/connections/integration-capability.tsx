"use client";

import { useState } from "react";
import { Alert, Button, Stack, Typography } from "@mui/material";
import { useRouter } from "next/navigation";
import type { AutomationListItemContract } from "@scarn/api/frontend-contracts";
import type { Grant } from "@scarn/sdk/definitions/steps";
import type { IntegrationCredentialChoice } from "@scarn/core/secrets/secret/contracts/secret-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { parseApiError } from "@/app/_lib/api-error";
import { IntegrationCredentialDialog } from "@/components/integrations/integration-credential-dialog";
import { CREDENTIAL_PLATFORMS } from "@/components/integrations/credential-platforms";
import { importSchedulesFor } from "@/components/integrations/import-schedules";
import {
  ReadinessError,
  useProjectReadiness,
} from "@/components/integrations/github-readiness";
import type { ProjectReadiness } from "@/components/integrations/project-event-api";
import {
  credentialPlatformFor,
  ProjectIntegrationDetails,
} from "../project-integration-card";
import { SlackIntegrationDetails } from "../project-slack-integration-card";
import { slackUninstallFlash } from "../slack-install-flash";
import type { Capability, ConnectionTarget } from "./connection-types";

type IntegrationTarget = Extract<
  ConnectionTarget,
  { type: "integration" | "slack" }
>;

export type IntegrationNotice = {
  severity: "success" | "warning" | "info" | "error";
  text: string;
};

export type IntegrationCapabilityDetailsProps = {
  projectId: string;
  capability: Capability;
  canWrite: boolean;
  automations: readonly AutomationListItemContract[];
  stepGrants: ReadonlyMap<string, readonly Grant[]>;
  onDisconnected?: (notice: IntegrationNotice) => void;
};

/** Place in the details slot; owns permission-gated actions as well as setup details. */
export function IntegrationCapabilityDetails(
  props: IntegrationCapabilityDetailsProps,
) {
  const readiness = useProjectReadiness(props.projectId);
  const hasGitHubApp = props.capability.targets.some(
    (target) =>
      target.type === "integration" && target.integration.kind === "github_app",
  );
  return (
    <Stack spacing={2} sx={{ mt: 1.5 }}>
      {hasGitHubApp && readiness.error ? (
        <ReadinessError onRetry={readiness.refresh} />
      ) : null}
      {props.capability.targets.map((target) =>
        target.type === "integration" || target.type === "slack" ? (
          <IntegrationTargetDetails
            key={target.integration.id}
            {...props}
            target={target}
            waitingAutomations={readiness.data?.automations ?? []}
            onChanged={readiness.refresh}
          />
        ) : null,
      )}
    </Stack>
  );
}

function IntegrationTargetDetails({
  projectId,
  target,
  canWrite,
  automations,
  stepGrants,
  waitingAutomations,
  onChanged,
  onDisconnected,
}: Omit<IntegrationCapabilityDetailsProps, "capability"> & {
  target: IntegrationTarget;
  waitingAutomations: ProjectReadiness["automations"];
  onChanged: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    severity: "success" | "warning" | "info" | "error";
    text: string;
  } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [credentialOpen, setCredentialOpen] = useState(false);
  const [removed, setRemoved] = useState(false);
  const { integration } = target;
  const platform =
    target.type === "integration"
      ? credentialPlatformFor(target.integration)
      : null;
  const changed = () => {
    router.refresh();
    onChanged();
  };
  const sync = async (credential?: IntegrationCredentialChoice) => {
    if (!canWrite || busy || removed || target.type !== "integration") return;
    setCredentialOpen(false);
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { data, error: apiError } = await getBrowserScarnApiClient()
        .api.projects({ projectId })
        .integrations({ integrationId: integration.id })
        .sync.post(credential);
      if (apiError) {
        setError(parseApiError(apiError, "Sync failed. Try again."));
        changed();
        return;
      }
      setNotice({
        severity: "success",
        text: `Synced ${String(data.totalUpserted)} work item${data.totalUpserted === 1 ? "" : "s"}.`,
      });
      changed();
    } catch {
      setError("Sync failed. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const disconnect = async () => {
    if (!canWrite || busy || removed || !confirming) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { data, error: apiError } = await getBrowserScarnApiClient()
        .api.projects({ projectId })
        .integrations({ integrationId: integration.id })
        .delete();
      if (apiError) {
        setError(
          parseApiError(apiError, "Could not disconnect the integration."),
        );
        return;
      }
      const outcome: IntegrationNotice =
        slackUninstallFlash(data.slackUninstall) ?? {
          severity: "success",
          text: "Disconnected. Imported work items are kept.",
        };
      if (onDisconnected) onDisconnected(outcome);
      else setNotice(outcome);
      setRemoved(true);
      setConfirming(false);
      changed();
    } catch {
      setError("Could not disconnect the integration. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack
      spacing={1.5}
      component="section"
      aria-label={`Integration ${integration.id}`}
    >
      {error ? <Alert severity="error">{error}</Alert> : null}
      {notice ? <Alert severity={notice.severity}>{notice.text}</Alert> : null}
      {!removed ? (
        <>
          {target.type === "slack" ? (
            <SlackIntegrationDetails
              key={`${integration.id}:${integration.updatedAt}`}
              projectId={projectId}
              initialIntegration={target.integration}
              canEdit={canWrite}
              disabled={busy}
              inlinePicker
              onChanged={changed}
            />
          ) : (
            <ProjectIntegrationDetails
              integration={target.integration}
              canWrite={canWrite}
              importSchedules={
                target.integration.kind === "jira" ||
                target.integration.kind === "github_token"
                  ? importSchedulesFor(
                      target.integration,
                      automations,
                      stepGrants,
                    )
                  : []
              }
              waitingAutomations={waitingAutomations}
            />
          )}
          {canWrite ? (
            <Stack spacing={1}>
              <Stack direction="row" spacing={1}>
                {target.type === "integration" ? (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      if (platform) setCredentialOpen(true);
                      else void sync();
                    }}
                  >
                    {busy ? "Working…" : "Sync now"}
                  </Button>
                ) : null}
                <Button
                  color="error"
                  disabled={busy}
                  onClick={() => {
                    setConfirming(true);
                  }}
                >
                  Disconnect
                </Button>
              </Stack>
              {confirming ? (
                <Alert severity="warning">
                  <Typography variant="body2">
                    Disconnect this integration? Imported work items are kept.
                    {target.type === "slack"
                      ? " If no other project uses this workspace, Scarn will also be removed from Slack."
                      : ""}
                  </Typography>
                  <Button
                    color="error"
                    disabled={busy}
                    onClick={() => {
                      void disconnect();
                    }}
                  >
                    Confirm disconnect
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setConfirming(false);
                    }}
                  >
                    Cancel
                  </Button>
                </Alert>
              ) : null}
            </Stack>
          ) : null}
          {canWrite && platform && credentialOpen ? (
            <IntegrationCredentialDialog
              platform={platform}
              open
              title={`Sync ${CREDENTIAL_PLATFORMS[platform].label}`}
              confirmLabel="Sync"
              onClose={() => {
                setCredentialOpen(false);
              }}
              onConfirm={(choice) => {
                void sync(choice);
              }}
            />
          ) : null}
        </>
      ) : null}
    </Stack>
  );
}

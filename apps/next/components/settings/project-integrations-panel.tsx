"use client";

import { useState, useTransition } from "react";
import NextLink from "next/link";
import {
  Alert,
  Button,
  Card,
  CardContent,
  Link,
  Stack,
  Typography,
} from "@mui/material";
import GitHubIcon from "@mui/icons-material/GitHub";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import { useRouter } from "next/navigation";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { parseApiError } from "@/app/_lib/api-error";
import type { IntegrationCredentialChoice } from "@scarn/core/secrets/secret/contracts/secret-contracts";
import type { AutomationListItemContract } from "@scarn/api/frontend-contracts";
import type { Grant } from "@scarn/sdk/definitions/steps";
import { IntegrationCredentialDialog } from "@/components/integrations/integration-credential-dialog";
import { CREDENTIAL_PLATFORMS } from "@/components/integrations/credential-platforms";
import { parseJiraProjectKeys } from "@/components/integrations/jira-site-fields";
import { importSchedulesFor } from "@/components/integrations/import-schedules";
import { githubInstallHref, slackInstallHref } from "@/app/_lib/scarn-api-url";
import type { SlackProjectIntegrationContract } from "@scarn/core/integrations/project-integration/contracts/project-integration-contracts";
import { useProjectPath } from "@/components/project-route-context";
import {
  ConnectBitbucketDialog,
  ConnectGitHubTokenDialog,
  ConnectJiraDialog,
} from "./project-integrations-panel-dialogs";
import {
  ProjectIntegrationCard,
  credentialPlatformFor,
  type ProjectIntegrationView,
} from "./project-integration-card";
import { ProjectSlackIntegrationCard } from "./project-slack-integration-card";
import { slackUninstallFlash } from "./slack-install-flash";
import {
  ReadinessError,
  useProjectReadiness,
} from "@/components/integrations/github-readiness";

export type { ProjectIntegrationView } from "./project-integration-card";

export type FlashMessage = {
  severity: "success" | "info" | "warning" | "error";
  text: string;
};

export function ProjectIntegrationsPanel({
  projectId,
  projectGitUrl,
  initialIntegrations,
  githubAppConfigured,
  slackConfigured = false,
  initialSlackIntegrations = [],
  automations,
  stepGrants,
  flashMessage,
}: {
  projectId: string;
  projectGitUrl: string;
  initialIntegrations: ProjectIntegrationView[];
  githubAppConfigured: boolean;
  /** Whether the server has the Slack app's credentials; hides Add to Slack when not. */
  slackConfigured?: boolean;
  initialSlackIntegrations?: readonly SlackProjectIntegrationContract[];
  /** The project's automations, to find each token integration's import schedule. */
  automations: readonly AutomationListItemContract[];
  /** Each step key's grants, from its highest active version. */
  stepGrants: ReadonlyMap<string, readonly Grant[]>;
  flashMessage: FlashMessage | null;
}) {
  const router = useRouter();
  const projectPath = useProjectPath();
  const readiness = useProjectReadiness(projectId);
  const [integrations, setIntegrations] = useState(initialIntegrations);
  const [slackIntegrations, setSlackIntegrations] = useState(
    initialSlackIntegrations,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [syncSummary, setSyncSummary] = useState<string | null>(null);
  const [removalNotice, setRemovalNotice] = useState<FlashMessage | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const [jiraConnectOpen, setJiraConnectOpen] = useState(false);
  const [jiraBaseUrl, setJiraBaseUrl] = useState("");
  const [jiraProjectKeysRaw, setJiraProjectKeysRaw] = useState("");
  const [jiraConnecting, setJiraConnecting] = useState(false);
  const [githubTokenConnectOpen, setGitHubTokenConnectOpen] = useState(false);
  const [bitbucketConnectOpen, setBitbucketConnectOpen] = useState(false);

  const [credentialDialogFor, setCredentialDialogFor] =
    useState<ProjectIntegrationView | null>(null);
  const credentialPlatform = credentialDialogFor
    ? credentialPlatformFor(credentialDialogFor)
    : null;

  const handleRemove = (integrationId: string) => {
    setErrorMessage(null);
    setRemovalNotice(null);
    startTransition(async () => {
      const client = getBrowserScarnApiClient();
      const { data, error } = await client.api
        .projects({ projectId })
        .integrations({ integrationId })
        .delete();
      if (error) {
        setErrorMessage(
          parseApiError(error, "Could not remove the integration."),
        );
        return;
      }
      setRemovalNotice(slackUninstallFlash(data.slackUninstall));
      setIntegrations((current) =>
        current.filter((entry) => entry.id !== integrationId),
      );
      setSlackIntegrations((current) =>
        current.filter((entry) => entry.id !== integrationId),
      );
    });
  };

  const handleSync = (
    integrationId: string,
    credential?: IntegrationCredentialChoice,
  ) => {
    setErrorMessage(null);
    setSyncSummary(null);
    setSyncingId(integrationId);
    startTransition(async () => {
      const client = getBrowserScarnApiClient();
      const { data, error } = await client.api
        .projects({ projectId })
        .integrations({ integrationId })
        .sync.post(credential);
      setSyncingId(null);
      if (error) {
        setErrorMessage(
          parseApiError(
            error,
            "Sync failed. Check the integration card for details.",
          ),
        );
        router.refresh();
        return;
      }
      setSyncSummary(
        `Synced ${String(data.totalUpserted)} work item${data.totalUpserted === 1 ? "" : "s"}.`,
      );
      router.refresh();
    });
  };

  const handleSyncClick = (integration: ProjectIntegrationView) => {
    if (credentialPlatformFor(integration) === null) {
      handleSync(integration.id);
    } else {
      setCredentialDialogFor(integration);
    }
  };

  const handleCredentialConfirm = (choice: IntegrationCredentialChoice) => {
    if (!credentialDialogFor) return;
    const integrationId = credentialDialogFor.id;
    setCredentialDialogFor(null);
    handleSync(integrationId, choice);
  };

  const handleJiraConnect = () => {
    setErrorMessage(null);
    setJiraConnecting(true);
    startTransition(async () => {
      const client = getBrowserScarnApiClient();
      const { data, error } = await client.api
        .projects({ projectId })
        .integrations.post({
          kind: "jira",
          externalScope: {
            baseUrl: jiraBaseUrl.trim(),
            projectKeys: parseJiraProjectKeys(jiraProjectKeysRaw),
          },
        });
      setJiraConnecting(false);
      if (error) {
        setErrorMessage(
          parseApiError(
            error,
            "Could not connect Jira. Check the URL and project keys.",
          ),
        );
        return;
      }
      setJiraConnectOpen(false);
      setJiraBaseUrl("");
      setJiraProjectKeysRaw("");
      setIntegrations((current) => [...current, data]);
    });
  };

  const connectHref = githubInstallHref({ projectId });
  const slackHref = slackInstallHref({
    projectId,
    returnTo: projectPath("settings"),
  });

  return (
    <Stack spacing={2}>
      {readiness.allowed ? (
        <Link
          component={NextLink}
          href={projectPath("settings", "deliveries")}
          variant="body2"
        >
          View recent deliveries →
        </Link>
      ) : null}
      {readiness.error ? <ReadinessError onRetry={readiness.refresh} /> : null}
      {readiness.allowed && !readiness.data && !readiness.error ? (
        <Typography variant="caption" color="text.secondary">
          Checking integration readiness…
        </Typography>
      ) : null}
      {flashMessage ? (
        <Alert severity={flashMessage.severity}>{flashMessage.text}</Alert>
      ) : null}
      {errorMessage ? <Alert severity="error">{errorMessage}</Alert> : null}
      {syncSummary ? <Alert severity="success">{syncSummary}</Alert> : null}
      {removalNotice ? (
        <Alert severity={removalNotice.severity}>{removalNotice.text}</Alert>
      ) : null}

      <Stack
        direction="row"
        spacing={1}
        justifyContent="flex-end"
        flexWrap="wrap"
        useFlexGap
      >
        {githubAppConfigured ? (
          <Button
            variant="outlined"
            startIcon={<GitHubIcon />}
            endIcon={<OpenInNewIcon />}
            href={connectHref}
          >
            Connect GitHub
          </Button>
        ) : null}
        <Button
          variant="outlined"
          startIcon={<GitHubIcon />}
          onClick={() => {
            setGitHubTokenConnectOpen(true);
          }}
        >
          Connect GitHub with a token
        </Button>
        {slackConfigured ? (
          <Button
            variant="outlined"
            endIcon={<OpenInNewIcon />}
            href={slackHref}
          >
            Add to Slack
          </Button>
        ) : null}
        <Button
          variant="outlined"
          onClick={() => {
            setBitbucketConnectOpen(true);
          }}
        >
          Connect Bitbucket
        </Button>
        <Button
          variant="contained"
          onClick={() => {
            setJiraConnectOpen(true);
          }}
        >
          Connect Jira
        </Button>
      </Stack>

      {!githubAppConfigured ? (
        <Alert severity="info">
          GitHub App is not configured. Set <code>GITHUB_APP_ID</code>,{" "}
          <code>GITHUB_APP_SLUG</code>, and <code>GITHUB_APP_PRIVATE_KEY</code>{" "}
          in your environment to connect GitHub through the App. You can still
          connect GitHub with a token.
        </Alert>
      ) : null}

      {slackIntegrations.length > 0 ? (
        <Stack spacing={1.5}>
          {slackIntegrations.map((integration) => (
            <ProjectSlackIntegrationCard
              key={integration.id}
              projectId={projectId}
              initialIntegration={integration}
              disabled={isPending}
              onRemove={() => {
                handleRemove(integration.id);
              }}
            />
          ))}
        </Stack>
      ) : null}

      {integrations.length === 0 && slackIntegrations.length === 0 ? (
        <Card variant="outlined">
          <CardContent>
            <Typography variant="body2">
              No integrations yet. Connect GitHub, Bitbucket or Jira to start
              ingesting issues.
            </Typography>
          </CardContent>
        </Card>
      ) : integrations.length === 0 ? null : (
        <Stack spacing={1.5}>
          {integrations.map((integration) => (
            <ProjectIntegrationCard
              key={integration.id}
              integration={integration}
              waitingAutomations={
                readiness.data?.integrations.find(
                  (entry) => entry.kind === "github_app",
                )?.waitingAutomations ?? []
              }
              isSyncing={syncingId === integration.id}
              disabled={isPending}
              importSchedules={
                integration.kind === "jira" ||
                integration.kind === "github_token"
                  ? importSchedulesFor(integration, automations, stepGrants)
                  : []
              }
              onSync={() => {
                handleSyncClick(integration);
              }}
              onRemove={() => {
                handleRemove(integration.id);
              }}
            />
          ))}
        </Stack>
      )}

      <ConnectJiraDialog
        open={jiraConnectOpen}
        jiraBaseUrl={jiraBaseUrl}
        jiraProjectKeysRaw={jiraProjectKeysRaw}
        jiraConnecting={jiraConnecting}
        onClose={() => {
          setJiraConnectOpen(false);
        }}
        onConfirm={handleJiraConnect}
        onJiraBaseUrlChange={setJiraBaseUrl}
        onJiraProjectKeysRawChange={setJiraProjectKeysRaw}
      />
      <ConnectGitHubTokenDialog
        open={githubTokenConnectOpen}
        projectId={projectId}
        initialGitUrl={projectGitUrl}
        onClose={() => {
          setGitHubTokenConnectOpen(false);
        }}
        onConnected={(integration) => {
          setGitHubTokenConnectOpen(false);
          setIntegrations((current) => [...current, integration]);
        }}
      />
      <ConnectBitbucketDialog
        open={bitbucketConnectOpen}
        projectId={projectId}
        initialGitUrl={projectGitUrl}
        onClose={() => {
          setBitbucketConnectOpen(false);
        }}
        onConnected={(integration) => {
          setBitbucketConnectOpen(false);
          setIntegrations((current) => [...current, integration]);
        }}
      />
      <IntegrationCredentialDialog
        platform={credentialPlatform ?? "jira"}
        open={credentialPlatform !== null}
        onClose={() => {
          setCredentialDialogFor(null);
        }}
        onConfirm={handleCredentialConfirm}
        title={`Sync ${CREDENTIAL_PLATFORMS[credentialPlatform ?? "jira"].label}`}
        confirmLabel="Sync"
      />
    </Stack>
  );
}

"use client";

import { useState } from "react";
import { Alert, Button, Stack, TextField } from "@mui/material";
import { useRouter } from "next/navigation";
import { parseGitHost } from "@scarn/shared-core/git-url";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { parseApiError } from "@/app/_lib/api-error";
import { checkIssueTracker } from "@/components/integrations/check-issue-tracker";
import {
  TokenCredentialForm,
  type VerifiedCredential,
} from "@/components/integrations/token-credential-form";
import {
  JiraSiteFields,
  parseJiraProjectKeys,
} from "@/components/integrations/jira-site-fields";
import { GitHubTokenHelp } from "@/components/integrations/github-token-help";
import { BitbucketTokenHelp } from "@/components/integrations/bitbucket-token-help";
import { githubOwner } from "@/components/projects/new/repo-host";
import type { ConnectContext } from "./connection-dialog";
import { DialogHeader } from "./dialog-chrome";

export function TokenConnectStep({
  projectId,
  initialGitUrl,
  row,
  method,
  onBack,
  onClose,
  onConnected,
}: ConnectContext & { projectId: string; initialGitUrl: string }) {
  const router = useRouter();
  const [gitUrl, setGitUrl] = useState(initialGitUrl);
  const [baseUrl, setBaseUrl] = useState("");
  const [keys, setKeys] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [connected, setConnected] = useState(false);
  const kind = method.id;
  const supported =
    method.type === "apiKey" &&
    (kind === "github_token" || kind === "bitbucket" || kind === "jira");
  const platform =
    kind === "github_token"
      ? "github"
      : kind === "bitbucket"
        ? "bitbucket"
        : "jira";
  const host = parseGitHost(gitUrl.trim());
  const projectKeys = parseJiraProjectKeys(keys);
  const validSite = (() => {
    try {
      const url = new URL(baseUrl.trim());
      return (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash
      );
    } catch {
      return false;
    }
  })();
  const ready =
    kind === "jira"
      ? validSite &&
        projectKeys.length > 0 &&
        projectKeys.every((key) => /^[A-Z][A-Z0-9_]*$/u.test(key))
      : host.host === platform;
  const connect = async ({ repo }: VerifiedCredential) => {
    if (!supported || !ready || saving) return;
    setError(null);
    setSaving(true);
    try {
      const integrations = getBrowserScarnApiClient().api.projects({
        projectId,
      }).integrations;
      const result =
        kind === "jira"
          ? await integrations.post({
              kind,
              externalScope: { baseUrl: baseUrl.trim(), projectKeys },
            })
          : kind === "github_token" && repo
            ? await integrations.post({
                kind,
                externalScope: { repos: [repo] },
              })
            : kind === "bitbucket" && host.host === "bitbucket"
              ? await integrations.post({
                  kind,
                  externalScope: {
                    repos: [
                      {
                        workspace: host.workspace,
                        slug: host.slug,
                        fullName: `${host.workspace}/${host.slug}`,
                      },
                    ],
                  },
                })
              : null;
      if (!result) {
        setError("Could not read that repository.");
        return;
      }
      if (result.error) {
        setError(
          parseApiError(result.error, "Could not connect the integration."),
        );
        return;
      }
      setConnected(true);
      router.refresh();
    } catch {
      setError("Could not connect the integration. Try again.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <DialogHeader title={`Connect ${row.label}`} onClose={onClose} />
      <Stack spacing={2} sx={{ p: 3 }}>
        {error ? <Alert severity="error">{error}</Alert> : null}
        {method.type === "apiKey" && method.warning ? (
          <Alert severity={connected ? "error" : "warning"}>
            {method.warning}
          </Alert>
        ) : null}
        {!supported ? (
          <Alert severity="info">This token method is not available.</Alert>
        ) : connected ? (
          <Button onClick={onConnected}>Done</Button>
        ) : (
          <>
            {kind === "jira" ? (
              <JiraSiteFields
                baseUrl={baseUrl}
                projectKeysRaw={keys}
                onBaseUrlChange={setBaseUrl}
                onProjectKeysRawChange={setKeys}
                disabled={saving}
              />
            ) : (
              <TextField
                label="Repository URL"
                value={gitUrl}
                disabled={saving}
                onChange={(event) => {
                  setGitUrl(event.target.value);
                }}
                required
              />
            )}
            <TokenCredentialForm
              platform={platform}
              ready={ready && !saving}
              help={
                platform === "github" ? (
                  <GitHubTokenHelp owner={githubOwner(gitUrl)} />
                ) : platform === "bitbucket" ? (
                  <BitbucketTokenHelp />
                ) : undefined
              }
              submitLabel="Check and connect"
              check={(credential) =>
                checkIssueTracker(
                  gitUrl.trim(),
                  kind === "jira"
                    ? {
                        type: "jira",
                        baseUrl: baseUrl.trim(),
                        projectKeys,
                        credential,
                      }
                    : platform === "github"
                      ? { type: "github_token", credential }
                      : { type: "bitbucket", credential },
                )
              }
              onVerified={(verified) => {
                void connect(verified);
              }}
            />
          </>
        )}
        <Button disabled={saving} onClick={onBack}>
          Back
        </Button>
      </Stack>
    </>
  );
}

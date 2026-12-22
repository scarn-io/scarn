"use client";

import { useEffect, useState } from "react";
import { Button, Link, Stack, Typography } from "@mui/material";
import {
  useHasProjectPermission,
  useIsProjectMember,
} from "@/components/project-route-context";
import { githubInstallHref } from "@/app/_lib/scarn-api-url";
import {
  loadProjectReadiness,
  type IntegrationRuleStatus,
  type ProjectReadiness,
} from "./project-event-api";

export function useProjectReadiness(projectId: string, revision = 0) {
  const isMember = useIsProjectMember();
  const canRead = useHasProjectPermission("executions:read");
  const allowed = isMember && canRead;
  const [state, setState] = useState<{
    projectId: string;
    data?: ProjectReadiness;
    error?: boolean;
  } | null>(null);
  const [refreshes, setRefreshes] = useState(0);
  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    setState(null);
    void loadProjectReadiness(projectId).then(
      (data) => {
        if (!cancelled) setState({ projectId, data });
      },
      () => {
        if (!cancelled) setState({ projectId, error: true });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [allowed, projectId, revision, refreshes]);
  const current = allowed && state?.projectId === projectId ? state : null;
  return {
    allowed,
    data: current?.data,
    error: current?.error ?? false,
    refresh: () => {
      setRefreshes((count) => count + 1);
    },
  };
}

const PERMISSION_LABELS: Record<string, string> = {
  actions: "Actions",
  checks: "Checks",
  pull_requests: "Pull requests",
};

export function githubReadinessAction(status: IntegrationRuleStatus): string {
  if (status.missingIntegration) return "Connect GitHub";
  if (status.missingPermissions.length > 0) {
    const permissions = status.missingPermissions.map((permission) => {
      const [name, level] = permission.split(":");
      return `${PERMISSION_LABELS[name ?? ""] ?? name ?? permission}:${level ?? "read"}`;
    });
    return `Approve ${permissions.join(", ")} on GitHub`;
  }
  if (status.unknown) return "Refresh or approve access on GitHub";
  return "Review event access on GitHub";
}

export function GitHubReadiness({
  projectId,
  statuses,
  canConnect = true,
}: {
  projectId: string;
  statuses: readonly IntegrationRuleStatus[];
  canConnect?: boolean;
}) {
  const waiting = statuses.filter(
    (status) => status.kind === "github_app" && !status.ready,
  );
  if (waiting.length === 0) return null;
  return (
    <Stack spacing={0.5} sx={{ mt: 1 }}>
      {waiting.map((status) => (
        <Stack key={status.event} spacing={0.5} alignItems="flex-start">
          <Typography
            variant="caption"
            color="warning.main"
            sx={{ overflowWrap: "anywhere" }}
          >
            {status.event}:{" "}
            {status.missingIntegration
              ? "This event needs a GitHub App connection. A token connection does not receive these events."
              : status.unknown
                ? "GitHub access has not been confirmed."
                : status.missingPermissions.length > 0
                  ? "GitHub needs additional permissions."
                  : `Missing event access: ${status.missingEvents.join(", ") || status.event}.`}
          </Typography>
          {status.missingIntegration &&
          !canConnect ? null : status.missingIntegration ? (
            <Link href={githubInstallHref({ projectId })} variant="caption">
              Connect GitHub
            </Link>
          ) : status.installationSettingsUrls.length > 0 ? (
            status.installationSettingsUrls.map((url, index) => (
              <Link
                key={url}
                href={url}
                variant="caption"
                target="_blank"
                rel="noopener noreferrer"
              >
                {githubReadinessAction(status)}
                {status.installationSettingsUrls.length > 1
                  ? ` (installation ${String(index + 1)})`
                  : ""}
              </Link>
            ))
          ) : (
            <Typography variant="caption" color="text.secondary">
              Ask an installation administrator to review GitHub App access.
            </Typography>
          )}
        </Stack>
      ))}
    </Stack>
  );
}

export function ReadinessError({ onRetry }: { onRetry: () => void }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center">
      <Typography variant="caption" color="text.secondary">
        Could not check integration readiness.
      </Typography>
      <Button size="small" onClick={onRetry}>
        Retry
      </Button>
    </Stack>
  );
}

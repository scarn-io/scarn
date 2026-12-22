import { Stack, Typography } from "@mui/material";
import type { UsageMeterContract } from "@scarn/api/frontend-contracts";
import { formatBytes, formatCount, UsageMetric } from "./usage-metric";

const formatResetDate = (isoDate: string): string =>
  new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(isoDate));

/**
 * Non-interactive sub-breakdown of the Storage bar's current value, split by
 * source (artifacts, archived task logs, saved agent sessions, project
 * store entries and project files). This is a live snapshot (see `usageStorageBreakdownSchema`), not a persisted counter, so it
 * is rendered as plain text rather than its own progress bar — there is no
 * separate "limit" for either source to bar against.
 */
function StorageBreakdown({
  artifactBytes,
  logBytes,
  sessionBytes,
  storeBytes,
  filesBytes,
}: {
  artifactBytes: number;
  logBytes: number;
  sessionBytes: number;
  storeBytes: number;
  filesBytes: number;
}) {
  return (
    <Stack
      direction="row"
      spacing={2}
      useFlexGap
      flexWrap="wrap"
      sx={{ pl: 0.25 }}
    >
      <Typography variant="caption" color="text.secondary">
        Artifacts: {formatBytes(artifactBytes)}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        Logs: {formatBytes(logBytes)}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        Sessions: {formatBytes(sessionBytes)}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        Store: {formatBytes(storeBytes)}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        Files: {formatBytes(filesBytes)}
      </Typography>
    </Stack>
  );
}

export function OrganizationUsagePanel({
  usage,
}: {
  usage: UsageMeterContract;
}) {
  return (
    <Stack spacing={3}>
      <Stack spacing={2.5}>
        <UsageMetric
          label="Writes"
          current={usage.writes}
          limit={usage.limits.maxWritesPerMonth}
          format={formatCount}
        />
        <UsageMetric
          label="Reads"
          current={usage.reads}
          limit={usage.limits.maxReadsPerMonth}
          format={formatCount}
        />
        <Stack spacing={0.5}>
          <UsageMetric
            label="Push sessions"
            current={usage.signalTokens}
            limit={usage.limits.maxSignalTokensPerMonth}
            format={formatCount}
          />
          {usage.limits.maxSignalTokensPerMonth !== null && (
            <Typography variant="body2" color="text.secondary">
              Each <code>scarn work</code> worker uses about 5 push sessions per
              hour while running. Over the limit, workers keep running and check
              for work by polling instead; restart them after the reset to turn
              push back on.
            </Typography>
          )}
        </Stack>
      </Stack>
      <Typography variant="body2" color="text.secondary">
        Writes, reads and push sessions reset on{" "}
        {formatResetDate(usage.resetsAt)}.
      </Typography>
      <Stack spacing={0.5}>
        <UsageMetric
          label="Storage"
          current={usage.storageBytes}
          limit={usage.limits.maxStorageBytes}
          format={formatBytes}
        />
        <StorageBreakdown
          artifactBytes={usage.storageBreakdown.artifactBytes}
          logBytes={usage.storageBreakdown.logBytes}
          sessionBytes={usage.storageBreakdown.sessionBytes}
          storeBytes={usage.storageBreakdown.storeBytes}
          filesBytes={usage.storageBreakdown.filesBytes}
        />
        <Typography variant="body2" color="text.secondary">
          Storage does not reset each period — it reflects data your
          organization currently retains and only decreases when artifacts,
          store entries or files are deleted, or logs expire.
        </Typography>
      </Stack>
    </Stack>
  );
}

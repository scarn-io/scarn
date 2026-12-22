import { Stack, Typography } from "@mui/material";
import type { StoreUsageContract } from "@scarn/api/frontend-contracts";
import { formatBytes, formatCount, UsageMetric } from "./usage-metric";

/**
 * The project store's entries against the plan's per-project cap, and its
 * bytes against the org's storage cap, which it shares with artifacts, logs
 * and sessions.
 */
export function ProjectStoreUsage({ usage }: { usage: StoreUsageContract }) {
  return (
    <Stack spacing={2.5}>
      <UsageMetric
        label="Entries"
        current={usage.entries}
        limit={usage.limits.maxEntries}
        format={formatCount}
      />
      <Stack spacing={0.5}>
        <UsageMetric
          label="Storage"
          current={usage.bytes}
          limit={usage.limits.maxStorageBytes}
          format={formatBytes}
        />
        <Typography variant="body2" color="text.secondary">
          Storage is shared with your organization&apos;s artifacts, logs and
          sessions, so the limit applies to all of them together.
        </Typography>
      </Stack>
    </Stack>
  );
}

import { Stack } from "@mui/material";
import type { ProjectFilesUsageContract } from "@scarn/api/frontend-contracts";
import { formatBytes, formatCount, UsageMetric } from "../usage-metric";

/**
 * The project's files against the plan's per-project cap, and their bytes
 * against the org's storage cap, which files share with artifacts, logs,
 * sessions and the store.
 */
export function FilesUsage({ usage }: { usage: ProjectFilesUsageContract }) {
  return (
    <Stack
      direction={{ xs: "column", sm: "row" }}
      spacing={{ xs: 1.5, sm: 4 }}
      component="section"
      aria-label="Files usage"
      sx={{ "& > *": { flex: 1, minWidth: 0 } }}
    >
      <UsageMetric
        label="Files"
        current={usage.files}
        limit={usage.limits.maxFiles}
        format={formatCount}
      />
      <UsageMetric
        label="Storage"
        current={usage.bytes}
        limit={usage.limits.maxStorageBytes}
        format={formatBytes}
      />
    </Stack>
  );
}

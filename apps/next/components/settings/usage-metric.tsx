import { LinearProgress, Stack, Typography } from "@mui/material";

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
const KIB = 1024;

export const formatBytes = (bytes: number): string => {
  if (bytes >= GIB) return `${(bytes / GIB).toFixed(2)} GiB`;
  if (bytes >= MIB) return `${(bytes / MIB).toFixed(1)} MiB`;
  if (bytes >= KIB) return `${(bytes / KIB).toFixed(1)} KiB`;
  return `${bytes.toLocaleString()} B`;
};

export const formatCount = (count: number): string => count.toLocaleString();

/**
 * Usage as a 0–100 percentage of the limit, clamped and guarding against a
 * zero/absent limit (which would otherwise divide by zero).
 */
const toPercent = (current: number, limit: number): number => {
  if (limit <= 0) return current > 0 ? 100 : 0;
  return Math.min(100, Math.round((current / limit) * 100));
};

/**
 * One usage figure against its limit: "current / limit (percent%)" over a
 * progress bar, or "current (no limit)" without a bar when `limit` is null.
 */
export function UsageMetric({
  label,
  current,
  limit,
  format,
}: {
  label: string;
  current: number;
  limit: number | null;
  format: (value: number) => string;
}) {
  if (limit === null) {
    return (
      <Stack
        direction="row"
        justifyContent="space-between"
        alignItems="baseline"
      >
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {label}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {format(current)} (no limit)
        </Typography>
      </Stack>
    );
  }

  const percent = toPercent(current, limit);
  return (
    <Stack spacing={0.75}>
      <Stack
        direction="row"
        justifyContent="space-between"
        alignItems="baseline"
      >
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {label}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {format(current)} / {format(limit)} ({percent}%)
        </Typography>
      </Stack>
      <LinearProgress
        variant="determinate"
        value={percent}
        aria-label={`${label} usage`}
        sx={{
          height: 8,
          borderRadius: 4,
          backgroundColor: "action.hover",
        }}
      />
    </Stack>
  );
}

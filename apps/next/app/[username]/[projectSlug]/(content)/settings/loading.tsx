import { Divider, Skeleton, Stack } from "@mui/material";

export default function SettingsLoading() {
  return (
    <Stack role="status" aria-label="Loading settings" aria-busy="true">
      <Skeleton variant="text" width={180} height={36} />
      <Skeleton variant="text" width="70%" />
      <Divider sx={{ my: 2.5 }} />
      <Stack spacing={3}>
        <Skeleton variant="text" width={220} height={32} />
        <Skeleton variant="rounded" height={160} />
        <Skeleton variant="text" width={180} height={32} />
        <Skeleton variant="rounded" height={160} />
      </Stack>
    </Stack>
  );
}

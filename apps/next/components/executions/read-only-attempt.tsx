"use client";

/** How an earlier attempt says it is read-only, and the way back to the latest. */

import { Alert, Button, Stack, Typography } from "@mui/material";

type ReadOnlyAttemptProps = { number: number; onShowLatest: () => void };

/** Where an alert's text starts: its icon and the gap after it. */
const ALERT_TEXT_INSET = 34;

/** Above the page's content while it shows an earlier attempt. */
export function ReadOnlyAttemptBanner({
  number,
  onShowLatest,
}: ReadOnlyAttemptProps) {
  return (
    <Alert
      severity="info"
      sx={{
        mb: 2,
        flexWrap: { xs: "wrap", sm: "nowrap" },
        "& .MuiAlert-message": { flex: "1 1 0" },
        "& .MuiAlert-action": {
          flexBasis: { xs: "100%", sm: "auto" },
          ml: { xs: 0, sm: "auto" },
          mr: { xs: 0, sm: -1 },
          pl: { xs: `${String(ALERT_TEXT_INSET)}px`, sm: 2 },
          pb: { xs: 0.75, sm: 0 },
        },
      }}
      action={
        <Button color="inherit" size="small" onClick={onShowLatest}>
          Go to latest attempt
        </Button>
      }
    >
      You&apos;re viewing attempt #{number}. Earlier attempts are read-only.
    </Alert>
  );
}

/** Stands where an earlier attempt's message box would be. */
export function ReadOnlyAttemptNote({
  number,
  onShowLatest,
}: ReadOnlyAttemptProps) {
  return (
    <Stack
      direction="row"
      alignItems="center"
      justifyContent="center"
      flexWrap="wrap"
      columnGap={1}
      sx={{ py: 1.5 }}
    >
      <Typography variant="body2" color="text.secondary">
        Attempt #{number} is over, so you can&apos;t reply or steer it.
      </Typography>
      <Button color="inherit" size="small" onClick={onShowLatest}>
        Go to latest attempt
      </Button>
    </Stack>
  );
}

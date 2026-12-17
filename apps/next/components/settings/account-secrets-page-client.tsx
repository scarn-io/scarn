"use client";

import { Stack } from "@mui/material";
import { ApiKeysPanel } from "./api-keys-panel";
import { UserSecretsPanel } from "./user-secrets-panel";

/**
 * Account → Secrets: everything the user has saved for themselves. Their
 * generic secrets first, then the fixed-kind API keys integrations pick from.
 */
export function AccountSecretsPageClient() {
  return (
    <Stack spacing={4}>
      <UserSecretsPanel />
      <ApiKeysPanel />
    </Stack>
  );
}

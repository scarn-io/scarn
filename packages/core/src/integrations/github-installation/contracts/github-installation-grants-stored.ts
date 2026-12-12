import { z } from "zod";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";
import type { GitHubInstallationGrants } from "../domain/github-installation-grants";

/** Frozen v1 shape for github_installations; null grants mean not yet observed. */
export const storedGitHubInstallationGrantsV1Schema = z
  .object({
    permissions: z.record(z.string(), z.string()),
    events: z.array(z.string()),
  })
  .nullable();

export const CURRENT_GITHUB_INSTALLATION_SCHEMA_VERSION = 1;

export const readStoredGitHubInstallationGrants = createStoredReader<
  { grantsJson: unknown },
  GitHubInstallationGrants | null,
  1
>({
  current: CURRENT_GITHUB_INSTALLATION_SCHEMA_VERSION,
  byVersion: {
    1: (columns) =>
      storedGitHubInstallationGrantsV1Schema.safeParse(columns.grantsJson),
  },
});

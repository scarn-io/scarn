import { z } from "zod";
import type { GitHubInstallationRepo } from "./github-installation-repo";
import { upsertGitHubInstallation } from "./upsert-github-installation";

const installationSchema = z.object({
  id: z.number(),
  account: z.object({ login: z.string(), type: z.string() }).nullish(),
  repository_selection: z.string().optional(),
  permissions: z.record(z.string(), z.string()),
  events: z.array(z.string()),
});

/** Shared ingestion seam for signed installation lifecycle payloads. */
export const recordGitHubInstallationGrants = async (
  input: { installation: unknown },
  repo: GitHubInstallationRepo,
): Promise<boolean> => {
  const parsed = installationSchema.safeParse(input.installation);
  if (!parsed.success) return false;
  const installation = parsed.data;
  const existing = await repo.findByInstallationId(String(installation.id));
  const accountType = installation.account?.type;
  const targetType = installation.repository_selection;
  await upsertGitHubInstallation(
    {
      installationId: String(installation.id),
      accountLogin:
        installation.account?.login ?? existing?.accountLogin ?? null,
      accountType:
        accountType === "User" || accountType === "Organization"
          ? accountType
          : (existing?.accountType ?? null),
      targetType:
        targetType === "all" || targetType === "selected"
          ? targetType
          : (existing?.targetType ?? null),
      selectedRepositories: existing?.selectedRepositories ?? null,
      grants: {
        permissions: installation.permissions,
        events: installation.events,
      },
    },
    repo,
  );
  return true;
};

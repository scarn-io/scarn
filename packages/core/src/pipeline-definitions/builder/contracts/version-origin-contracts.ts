import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { z } from "zod";
import {
  GIT_BRANCH_MAX_LENGTH,
  isGitCommit,
  type VersionProvenance,
} from "../domain/version-origin";

/**
 * The git commit and branch a push was made from, which the CLI sends when
 * it can read them. Optional on every push endpoint; the route, not the
 * client, sets the version's origin.
 */
export const pushGitInputSchema = z.object({
  gitCommit: z
    .string()
    .trim()
    .refine(isGitCommit, "gitCommit must be 7 to 64 hex characters")
    .optional(),
  gitBranch: z.string().trim().min(1).max(GIT_BRANCH_MAX_LENGTH).optional(),
});

export type PushGitInput = z.infer<typeof pushGitInputSchema>;

/** Where a version came from and who made it, on version read contracts. */
export const versionProvenanceSchema = z.object({
  /** `push`, `builder` or `library:<publisher>/<key>@<version>`. */
  origin: z.string(),
  createdByUserId: uuidV7Schema.nullable(),
  gitCommit: z.string().nullable(),
  gitBranch: z.string().nullable(),
});

export type VersionProvenanceContract = z.infer<typeof versionProvenanceSchema>;

export const versionProvenanceToContract = (
  version: VersionProvenance,
): VersionProvenanceContract => ({
  origin: version.origin,
  createdByUserId: version.createdByUserId,
  gitCommit: version.gitCommit,
  gitBranch: version.gitBranch,
});

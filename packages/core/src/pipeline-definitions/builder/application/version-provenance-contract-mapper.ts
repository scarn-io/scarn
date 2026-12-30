import type { VersionProvenanceContract } from "../contracts/version-origin-contracts";
import type { VersionProvenance } from "../domain/version-origin";

export const versionProvenanceToContract = (
  version: VersionProvenance,
): VersionProvenanceContract => ({
  origin: version.origin,
  createdByUserId: version.createdByUserId,
  gitCommit: version.gitCommit,
  gitBranch: version.gitBranch,
});

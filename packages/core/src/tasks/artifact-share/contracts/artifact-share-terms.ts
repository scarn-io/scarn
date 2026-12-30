export const ARTIFACT_SHARE_CREATED_VIA = ["person", "step"] as const;

export type ArtifactShareCreatedVia =
  (typeof ARTIFACT_SHARE_CREATED_VIA)[number];

/**
 * What a bundle's share link looks like to the dashboard:
 * - `private`: no active share;
 * - `shared`: an active share whose link works;
 * - `expired`: the bundle aged past retention, so no link can work;
 * - `deleted`: the bundle was deleted;
 * - `unavailable`: sharing is not configured on this server (decision 14).
 */
export const ARTIFACT_SHARE_STATUSES = [
  "private",
  "shared",
  "expired",
  "deleted",
  "unavailable",
] as const;

export type ArtifactShareStatus = (typeof ARTIFACT_SHARE_STATUSES)[number];

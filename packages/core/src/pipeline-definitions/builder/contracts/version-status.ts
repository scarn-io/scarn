/**
 * A pipeline graph or automation version's status (ADR 0029): a `draft` was
 * saved by a builder session and never runs; an `active` version is live.
 */
export const versionStatusValues = ["draft", "active"] as const;

export type VersionStatus = (typeof versionStatusValues)[number];

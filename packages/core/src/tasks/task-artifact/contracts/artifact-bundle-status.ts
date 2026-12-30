/**
 * Artifact bundle rules: naming, root/entry path validation, and size limits.
 *
 * Path conventions:
 * - `rootPath` is a run-relative store path (the folder under
 *   `artifacts/<projectId>/<taskRunId>/`).
 * - `entryPath` and member paths are relative to the bundle root.
 * - A member file's run-relative store path is `<rootPath>/<memberPath>`
 *   (see {@link bundleMemberStorePath}).
 */

export const ARTIFACT_BUNDLE_STATUSES = ["pending", "ready", "failed"] as const;

export type ArtifactBundleStatus = (typeof ARTIFACT_BUNDLE_STATUSES)[number];

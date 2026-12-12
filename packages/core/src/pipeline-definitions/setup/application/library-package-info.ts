/**
 * The `@scarn/sdk` the server builds library entries with (setups-and-library
 * decision 12): its version, recorded as a setup's `resolvedVersion` and in
 * its versions' origin, and the published tarball's integrity, which a code
 * step's package entrypoint needs so the worker can check what it installs.
 * `integrity` is null when the server doesn't know it (an unpublished
 * workspace build): then entries with code steps can't be installed.
 */
export type LibraryPackageInfo = {
  readonly version: string;
  readonly integrity: string | null;
};

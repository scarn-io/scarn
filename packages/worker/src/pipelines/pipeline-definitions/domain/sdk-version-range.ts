/**
 * The `@scarn/sdk` versions this CLI/worker can drive. The tool-contract
 * scripts it runs in a user's repo (push, build, studio collect, MCP handles,
 * the code step runner) import the user's installed SDK, and recognise its
 * definitions by the SDK's `Symbol.for("scarn.tag")` brands, so an SDK from
 * outside this range fails silently or confusingly rather than loudly.
 *
 * Bump deliberately: raise {@link SDK_VERSION_MIN} when the CLI starts relying
 * on something an older SDK lacks, and {@link SDK_VERSION_MAX_EXCLUSIVE} when
 * a new SDK major/minor line is known to work with this CLI.
 *
 * `SDK_VERSION_MIN` is the first release expected to ship symbol brands (the
 * release after `0.8.40`); confirm it when that release is cut.
 */
export const SDK_VERSION_MIN = "0.8.41";

/** The first `@scarn/sdk` version this CLI does not know how to drive. */
export const SDK_VERSION_MAX_EXCLUSIVE = "1.0.0";

type SemverCore = readonly [number, number, number];

/** The `major.minor.patch` core of `version`, ignoring prerelease/build tags. */
export function parseSemverCore(version: string): SemverCore | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/u.exec(version.trim());
  if (match === null) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareCores(a: SemverCore, b: SemverCore): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

export type SdkVersionVerdict =
  | { kind: "supported" }
  | { kind: "dev-build" }
  | { kind: "too-old"; min: string }
  | { kind: "too-new"; maxExclusive: string };

/**
 * Where `version` sits against the supported range. A `0.0.0` version (the
 * workspace package and `pack:local` tarballs) or one that isn't semver is a
 * dev build and always passes; prerelease tags are compared by their core.
 */
export function classifySdkVersion(
  version: string,
  range: { min: string; maxExclusive: string } = {
    min: SDK_VERSION_MIN,
    maxExclusive: SDK_VERSION_MAX_EXCLUSIVE,
  },
): SdkVersionVerdict {
  const core = parseSemverCore(version);
  if (core === null || compareCores(core, [0, 0, 0]) === 0) {
    return { kind: "dev-build" };
  }
  const min = parseSemverCore(range.min);
  const max = parseSemverCore(range.maxExclusive);
  if (min !== null && compareCores(core, min) < 0) {
    return { kind: "too-old", min: range.min };
  }
  if (max !== null && compareCores(core, max) >= 0) {
    return { kind: "too-new", maxExclusive: range.maxExclusive };
  }
  return { kind: "supported" };
}

import type { ResolvedEnvironmentRef } from "@scarn/core/common/contracts/environment";
import { CoreValidationError } from "@scarn/core/lib/errors";

/**
 * The first Scarn CLI release whose worker runs an `image` runtime. Older
 * workers reject the run's environment after cloning with a schema error, so
 * the server refuses them the run's context with an upgrade message instead.
 * Set to the release that ships image runtimes.
 */
export const IMAGE_RUNTIME_MIN_CLI_VERSION = "0.8.37";

export const CLI_UPGRADE_REQUIRED = "CLI_UPGRADE_REQUIRED";

const RELEASE_VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/;

const releaseParts = (version: string): [number, number, number] | null => {
  const match = RELEASE_VERSION.exec(version.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
};

/**
 * Whether a worker reporting `cliVersion` is a release older than
 * `minVersion`. Unknown versions, dev builds (`+dev.<id>`), source and canary
 * builds (`0.0.0…`) and anything unparseable count as current.
 */
export const isCliReleaseOlderThan = (
  cliVersion: string | null,
  minVersion: string,
): boolean => {
  if (cliVersion === null) return false;
  const version = releaseParts(cliVersion);
  const min = releaseParts(minVersion);
  if (version === null || min === null) return false;
  if (version.every((part) => part === 0)) return false;
  for (const [index, part] of version.entries()) {
    const minPart = min[index] ?? 0;
    if (part !== minPart) return part < minPart;
  }
  return false;
};

/** The image the run's environment names, or null for any other runtime. */
export const imageRuntimeRef = (
  environment: ResolvedEnvironmentRef,
): string | null => {
  if (environment === null) return null;
  const runtime =
    environment.kind === "inline"
      ? environment.runtime
      : "content" in environment
        ? environment.content.runtime
        : undefined;
  return runtime?.kind === "image" ? runtime.ref : null;
};

/**
 * A 422 telling the user to upgrade when the run's environment uses an image
 * runtime and the claiming worker's CLI is a release too old to run it, or
 * `null` when the worker can take the run.
 */
export const imageRuntimeWorkerMisfit = ({
  environment,
  cliVersion,
}: {
  environment: ResolvedEnvironmentRef;
  cliVersion: string | null;
}): CoreValidationError | null => {
  const ref = imageRuntimeRef(environment);
  if (
    ref === null ||
    !isCliReleaseOlderThan(cliVersion, IMAGE_RUNTIME_MIN_CLI_VERSION)
  ) {
    return null;
  }
  return new CoreValidationError(
    `This step runs on the image runtime (${ref}), which the worker's Scarn CLI ${String(cliVersion)} does not support. Upgrade the Scarn CLI to ${IMAGE_RUNTIME_MIN_CLI_VERSION} or later and restart the worker.`,
    CLI_UPGRADE_REQUIRED,
    { cliVersion, minCliVersion: IMAGE_RUNTIME_MIN_CLI_VERSION, image: ref },
  );
};

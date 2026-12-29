import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { CoreError } from "../../../lib/errors";
import {
  classifySdkVersion,
  SDK_VERSION_MAX_EXCLUSIVE,
  SDK_VERSION_MIN,
} from "../domain/sdk-version-range";

export const SDK_VERSION_UNSUPPORTED = "SDK_VERSION_UNSUPPORTED";

/**
 * The user's installed `@scarn/sdk` is outside the range this CLI/worker
 * supports. `meta.fix` says which side to upgrade: the SDK or `scarn`.
 */
export class SdkVersionUnsupportedError extends CoreError {
  constructor(input: {
    message: string;
    installedVersion: string;
    packageJsonPath: string;
    fix: "upgrade-sdk" | "upgrade-cli";
  }) {
    super({
      code: SDK_VERSION_UNSUPPORTED,
      message: input.message,
      status: 422,
      meta: {
        installedVersion: input.installedVersion,
        packageJsonPath: input.packageJsonPath,
        fix: input.fix,
        supportedMin: SDK_VERSION_MIN,
        supportedMaxExclusive: SDK_VERSION_MAX_EXCLUSIVE,
      },
    });
  }
}

export type InstalledSdk = { version: string; packageJsonPath: string };

/**
 * Finds the `@scarn/sdk/package.json` a module in `fromDir` would import,
 * walking up `node_modules` directories as Node resolution does (the SDK's
 * `exports` map has no `./package.json` entry, so `require.resolve` can't).
 * Stops after `stopAt` when given. Returns `null` when none is installed.
 */
export function findInstalledSdk(
  fromDir: string,
  options: { stopAt?: string | undefined } = {},
): InstalledSdk | null {
  const stopAt = options.stopAt === undefined ? null : resolve(options.stopAt);
  let dir = resolve(fromDir);
  for (;;) {
    const packageJsonPath = join(
      dir,
      "node_modules",
      "@scarn",
      "sdk",
      "package.json",
    );
    const version = readVersion(packageJsonPath);
    if (version !== null) return { version, packageJsonPath };
    const parent = dirname(dir);
    if (dir === stopAt || parent === dir) return null;
    dir = parent;
  }
}

function readVersion(packageJsonPath: string): string | null {
  let raw: string;
  try {
    raw = readFileSync(packageJsonPath, "utf8");
  } catch {
    return null;
  }
  try {
    const version = (JSON.parse(raw) as { version?: unknown }).version;
    return typeof version === "string" ? version : "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * Checks the `@scarn/sdk` a module in `fromDir` would load against the range
 * this CLI/worker supports, before user-repo tooling runs against it. Throws
 * {@link SdkVersionUnsupportedError} when it's too old or too new; a missing
 * SDK returns `null` so callers keep their own "install dependencies" errors.
 * `0.0.0` (workspace and `pack:local` builds) always passes.
 */
export function checkInstalledSdkVersion(input: {
  fromDir: string;
  stopAt?: string | undefined;
}): InstalledSdk | null {
  const installed = findInstalledSdk(input.fromDir, { stopAt: input.stopAt });
  if (installed === null) return null;
  const verdict = classifySdkVersion(installed.version);
  if (verdict.kind === "too-old") {
    throw new SdkVersionUnsupportedError({
      message:
        `The installed @scarn/sdk is ${installed.version} (${installed.packageJsonPath}), ` +
        `but this version of scarn needs @scarn/sdk >= ${verdict.min}. ` +
        `Upgrade @scarn/sdk to >= ${verdict.min}, e.g. \`npm install @scarn/sdk@latest\` ` +
        `in ${dirname(dirname(dirname(dirname(installed.packageJsonPath))))}.`,
      installedVersion: installed.version,
      packageJsonPath: installed.packageJsonPath,
      fix: "upgrade-sdk",
    });
  }
  if (verdict.kind === "too-new") {
    throw new SdkVersionUnsupportedError({
      message:
        `The installed @scarn/sdk is ${installed.version} (${installed.packageJsonPath}), ` +
        `newer than this version of scarn supports (< ${verdict.maxExclusive}). ` +
        "Upgrade scarn, e.g. `npm i -g @scarn/cli@latest`.",
      installedVersion: installed.version,
      packageJsonPath: installed.packageJsonPath,
      fix: "upgrade-cli",
    });
  }
  return installed;
}

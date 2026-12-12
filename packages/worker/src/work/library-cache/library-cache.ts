/**
 * The worker's cache of packages that package code steps run from
 * (`~/.scarn/library-cache/<package>@<version>`, a scoped name's `/` written
 * as `+`). The project's checkout is not involved.
 *
 * Installing a version:
 *   1. the entrypoint is checked against the write rules again, so a spec
 *      that isn't an exact registry version is refused before any download;
 *   2. the tarball is fetched and its sha512 compared with `integrity` before
 *      anything is written;
 *   3. it is installed with its dependencies into a private staging folder
 *      by `bun install --ignore-scripts --production --linker hoisted`, so no
 *      package script runs and `node_modules` holds real folders (a copy of
 *      it into a container's workspace keeps working);
 *   4. a marker naming the integrity is written and the folder is renamed
 *      into place. A rename is atomic, so a concurrent install of the same
 *      version either wins or finds a complete folder and discards its own.
 *
 * A folder with a marker is reused; one whose marker names another integrity
 * fails the step rather than running code that wasn't checked.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  packageEntrypointSchema,
  packageEntrypointSpecifier,
  type PackageEntrypoint,
} from "@scarn/sdk/contracts/package-entrypoint";
import { createUuidV7 } from "../../common/contracts/uuid-v7";
import {
  createNpmRegistryFetcher,
  type PackageFetcher,
} from "./package-fetcher";

const execFileAsync = promisify(execFile);

export const LIBRARY_CACHE_MARKER = ".scarn-library-cache.json";

const TARBALL_FILE = "package.tgz";

/** An installed package entrypoint, as host paths. */
export type InstalledPackageEntrypoint = {
  /** The version's cache folder. */
  dir: string;
  /** The file `module` resolves to through the package's `exports`. */
  modulePath: string;
};

export type LibraryCache = {
  install(entrypoint: PackageEntrypoint): Promise<InstalledPackageEntrypoint>;
};

/** The entrypoint names a spec the worker can't install. */
export class UnsupportedPackageEntrypointError extends Error {
  override readonly name = "UnsupportedPackageEntrypointError";
}

/** The downloaded (or cached) package is not the one the step names. */
export class PackageIntegrityError extends Error {
  override readonly name = "PackageIntegrityError";
}

/** Runs the package manager in `dir`, installing what its package.json names. */
export type InstallPackageDependencies = (dir: string) => Promise<void>;

/**
 * `bun install` through the worker's own executable: `process.execPath` is
 * bun in development, and the compiled worker acts as the bun CLI with
 * `BUN_BE_BUN=1`.
 */
export const bunInstallPackageDependencies: InstallPackageDependencies = async (
  dir,
) => {
  try {
    await execFileAsync(
      process.execPath,
      [
        "install",
        "--ignore-scripts",
        "--production",
        "--linker",
        "hoisted",
        "--no-progress",
      ],
      { cwd: dir, env: { ...process.env, BUN_BE_BUN: "1" } },
    );
  } catch (error) {
    const execError = error as { stderr?: string; message: string };
    throw new Error(
      `Could not install the package's dependencies: ${execError.stderr?.trim() || execError.message}`,
    );
  }
};

export const defaultLibraryCacheRoot = (): string =>
  path.join(os.homedir(), ".scarn", "library-cache");

/** `@scarn/sdk` at `0.14.2` → `@scarn+sdk@0.14.2`. */
export const libraryCacheDirName = (packageName: string, version: string) =>
  `${packageName.replace("/", "+")}@${version}`;

export const sha512Integrity = (bytes: Uint8Array): string =>
  `sha512-${createHash("sha512").update(bytes).digest("base64")}`;

type Marker = { package: string; version: string; integrity: string };

async function readMarker(dir: string): Promise<Marker | null> {
  try {
    return JSON.parse(
      await readFile(path.join(dir, LIBRARY_CACHE_MARKER), "utf8"),
    ) as Marker;
  } catch {
    return null;
  }
}

function parseEntrypoint(entrypoint: PackageEntrypoint): PackageEntrypoint {
  const parsed = packageEntrypointSchema.safeParse(entrypoint);
  if (!parsed.success) {
    const reasons = parsed.error.issues
      .map(
        (issue) => `${issue.path.join(".") || "entrypoint"}: ${issue.message}`,
      )
      .join("; ");
    throw new UnsupportedPackageEntrypointError(
      `Package entrypoint ${entrypoint.package}@${entrypoint.resolvedVersion} is not supported: ${reasons}`,
    );
  }
  return parsed.data;
}

async function resolveModule(
  cacheDir: string,
  entrypoint: PackageEntrypoint,
): Promise<InstalledPackageEntrypoint> {
  const specifier = packageEntrypointSpecifier(entrypoint);
  const dir = await realpath(cacheDir);
  try {
    return { dir, modulePath: await realpath(Bun.resolveSync(specifier, dir)) };
  } catch (error) {
    throw new Error(
      `Package ${entrypoint.package}@${entrypoint.resolvedVersion} has no module "${entrypoint.module}" (${error instanceof Error ? error.message : String(error)})`,
    );
  }
}

async function checkedMarker(
  dir: string,
  entrypoint: PackageEntrypoint,
): Promise<boolean> {
  const marker = await readMarker(dir);
  if (!marker) return false;
  if (marker.integrity !== entrypoint.integrity) {
    throw new PackageIntegrityError(
      `The cached ${entrypoint.package}@${entrypoint.resolvedVersion} has integrity ${marker.integrity}, not the step's ${entrypoint.integrity}`,
    );
  }
  return true;
}

export function createLibraryCache(
  options: {
    root?: string;
    fetcher?: PackageFetcher;
    installDependencies?: InstallPackageDependencies;
  } = {},
): LibraryCache {
  const root = options.root ?? defaultLibraryCacheRoot();
  const installDependencies =
    options.installDependencies ?? bunInstallPackageDependencies;
  let fetcher = options.fetcher;

  return {
    async install(rawEntrypoint) {
      const entrypoint = parseEntrypoint(rawEntrypoint);
      const version = entrypoint.resolvedVersion;
      const dir = path.join(
        root,
        libraryCacheDirName(entrypoint.package, version),
      );
      if (await checkedMarker(dir, entrypoint)) {
        return await resolveModule(dir, entrypoint);
      }

      fetcher ??= createNpmRegistryFetcher();
      const tarball = await fetcher.fetchTarball({
        packageName: entrypoint.package,
        version,
      });
      const actual = sha512Integrity(tarball);
      if (actual !== entrypoint.integrity) {
        throw new PackageIntegrityError(
          `${entrypoint.package}@${version} failed its integrity check: expected ${entrypoint.integrity}, got ${actual}`,
        );
      }

      await mkdir(root, { recursive: true });
      const staging = path.join(root, `.staging-${createUuidV7()}`);
      try {
        await mkdir(staging);
        await writeFile(path.join(staging, TARBALL_FILE), tarball);
        await writeFile(
          path.join(staging, "package.json"),
          JSON.stringify({
            private: true,
            dependencies: { [entrypoint.package]: `file:./${TARBALL_FILE}` },
          }),
        );
        await installDependencies(staging);
        const marker: Marker = {
          package: entrypoint.package,
          version,
          integrity: entrypoint.integrity,
        };
        await writeFile(
          path.join(staging, LIBRARY_CACHE_MARKER),
          JSON.stringify(marker),
        );
        try {
          await rename(staging, dir);
        } catch (error) {
          if (!(await checkedMarker(dir, entrypoint))) throw error;
        }
      } finally {
        await rm(staging, { recursive: true, force: true });
      }
      return await resolveModule(dir, entrypoint);
    },
  };
}

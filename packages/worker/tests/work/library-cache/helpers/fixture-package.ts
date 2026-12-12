/**
 * A tiny package whose `lib/steps` module exports `makeStep(options)`, a
 * factory returning a code step with `options.key`. Its `fn` returns
 * `{ version, doubled }`, so runs of two versions tell themselves apart.
 * Packed with `tar` the way npm packs one (`package/` prefix), and served by
 * a fake {@link PackageFetcher} that records each fetch.
 */
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { PackageFetcher } from "../../../../src/work/library-cache/package-fetcher";
import { sha512Integrity } from "../../../../src/work/library-cache/library-cache";

const execFileAsync = promisify(execFile);

export const FIXTURE_PACKAGE = "@acme/scarn-steps";

export type FixtureTarball = {
  version: string;
  bytes: Uint8Array;
  integrity: string;
};

export async function packFixturePackage(
  version: string,
  options: { postinstallMarker?: string } = {},
): Promise<FixtureTarball> {
  const workDir = await mkdtemp(path.join(os.tmpdir(), "scarn-fixture-pkg-"));
  try {
    const packageDir = path.join(workDir, "package");
    await mkdir(path.join(packageDir, "lib"), { recursive: true });
    await writeFile(
      path.join(packageDir, "package.json"),
      JSON.stringify({
        name: FIXTURE_PACKAGE,
        version,
        type: "module",
        exports: { "./lib/steps": "./lib/steps.mjs" },
        ...(options.postinstallMarker
          ? {
              scripts: {
                postinstall: `node -e "require('fs').writeFileSync('${options.postinstallMarker}', 'ran')"`,
              },
            }
          : {}),
      }),
    );
    await writeFile(
      path.join(packageDir, "lib", "steps.mjs"),
      `export function makeStep(options) {
  return {
    key: options.key,
    name: "Fixture step",
    kind: "code",
    entrypoint: {
      fn: (input) => ({ version: "${version}", doubled: input.n * (options.factor ?? 2) }),
    },
  };
}
export const notAFactory = 1;
`,
    );
    const tarball = path.join(workDir, "package.tgz");
    await execFileAsync("tar", ["-czf", tarball, "-C", workDir, "package"]);
    const bytes = new Uint8Array(await readFile(tarball));
    return { version, bytes, integrity: sha512Integrity(bytes) };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

export function fakeFetcher(
  tarballs: readonly FixtureTarball[],
): PackageFetcher & {
  fetched: string[];
} {
  const fetched: string[] = [];
  return {
    fetched,
    fetchTarball({ packageName, version }) {
      fetched.push(`${packageName}@${version}`);
      const tarball = tarballs.find(
        (candidate) => candidate.version === version,
      );
      if (packageName !== FIXTURE_PACKAGE || !tarball) {
        return Promise.reject(
          new Error(`no tarball for ${packageName}@${version}`),
        );
      }
      return Promise.resolve(tarball.bytes);
    },
  };
}

export const packageEntrypoint = (
  tarball: FixtureTarball,
  overrides: Record<string, unknown> = {},
) => ({
  kind: "package" as const,
  package: FIXTURE_PACKAGE,
  versionSpec: tarball.version,
  resolvedVersion: tarball.version,
  integrity: tarball.integrity,
  module: "lib/steps",
  factory: "makeStep",
  options: { key: "fixture-step" },
  ...overrides,
});

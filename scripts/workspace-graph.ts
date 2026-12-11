/**
 * Reads the Bun workspace packages listed by the root `package.json`
 * `workspaces` globs. Shared by the e2e build-input hash
 * (`apps/next/tests/e2e/build-input-hash.ts`) and `affected-workspaces.ts`.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export type WorkspacePackage = {
  dir: string;
  /** Names from `dependencies` and `peerDependencies`. */
  dependencies: string[];
  /** Names from `devDependencies`. */
  devDependencies: string[];
};

export const readWorkspacePackages = (
  repoRoot: string,
): Map<string, WorkspacePackage> => {
  const rootManifest = JSON.parse(
    readFileSync(resolve(repoRoot, "package.json"), "utf8"),
  ) as { workspaces?: string[] };
  const packages = new Map<string, WorkspacePackage>();

  for (const pattern of rootManifest.workspaces ?? []) {
    const glob = new Bun.Glob(`${pattern}/package.json`);
    for (const manifestPath of glob.scanSync({ cwd: repoRoot })) {
      const manifest = JSON.parse(
        readFileSync(resolve(repoRoot, manifestPath), "utf8"),
      ) as {
        name?: string;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
      };
      if (!manifest.name) {
        continue;
      }
      packages.set(manifest.name, {
        dir: dirname(manifestPath),
        dependencies: Object.keys({
          ...manifest.dependencies,
          ...manifest.peerDependencies,
        }),
        devDependencies: Object.keys(manifest.devDependencies ?? {}),
      });
    }
  }

  return packages;
};

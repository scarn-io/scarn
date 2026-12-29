#!/usr/bin/env bun

import { $ } from "bun";
import { cp, readdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fixDeclarationImports } from "./fix-declaration-imports";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
process.chdir(projectRoot);

const distDir = resolve(projectRoot, process.argv[2] ?? "dist");
const pkg = (await Bun.file(resolve(projectRoot, "package.json")).json()) as {
  exports: Record<string, string>;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

const external = [
  ...Object.keys(pkg.dependencies ?? {}),
  ...Object.keys(pkg.peerDependencies ?? {}),
].flatMap((name) => [name, `${name}/*`]);

const entrypoints = [
  ...new Set(
    Object.values(pkg.exports).map((value) => resolve(projectRoot, value)),
  ),
];

await rm(distDir, { recursive: true, force: true });

const result = await Bun.build({
  entrypoints,
  outdir: distDir,
  // Emit entrypoints flat under `dist/` so their relative imports of shared
  // chunks stay valid; moving them after the build would break those paths.
  root: resolve(projectRoot, "src"),
  format: "esm",
  // `bun` target keeps `node:*` imports external rather than polyfilling them
  // (which the browser target does, dropping members like `readdirSync`). The
  // SDK runs in bun/node/deno; there is no browser use case today.
  target: "bun",
  // Entrypoints share module-level state (the pipelines registry WeakMaps):
  // without splitting each entrypoint inlines its own copy, so steps defined
  // via `@scarn/sdk/steps` are invisible to `definePipeline`.
  splitting: true,
  // Users install dependencies and peers themselves; inlining them would give
  // the SDK its own copy (a user's `zod` and the SDK's `z` would differ).
  external,
});

if (!result.success) {
  for (const log of result.logs) {
    console.error(log);
  }
  process.exit(1);
}

await $`bunx tsc --project tsconfig.build.json --declarationDir ${distDir}`;

// Flatten tsc output after monorepo path resolution widens rootDir.
const nestedSrcDir = resolve(distDir, "packages/sdks/js/src");
for (const entry of await readdir(nestedSrcDir).catch(() => [])) {
  await cp(resolve(nestedSrcDir, entry), resolve(distDir, entry), {
    recursive: true,
  });
}

for (const dir of ["packages", "apps", "src"]) {
  await rm(resolve(distDir, dir), { recursive: true, force: true });
}

await fixDeclarationImports(distDir);

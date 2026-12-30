import { builtinModules } from "node:module";
import path from "node:path";
import { Glob } from "bun";
import { describe, expect, test } from "bun:test";

/**
 * Every `contracts/` file in core is portable: `apps/next` imports them into
 * the browser bundle, and future clients may too. This bundles all of them
 * for the browser and fails if any of them, through any chain of runtime
 * imports (type-only imports are erased), reaches a Node builtin, a
 * server-only package, or core's `application/` or `infra/` layers.
 *
 * Contracts may import `domain/` and `entities/` files, as long as those
 * stay portable too. When this fails, the message shows the chain from a
 * contract to the offending import: move what the contract needs into
 * `contracts/` (or a pure `domain/` file), or make the import type-only.
 */

const PACKAGE_DIR = path.resolve(import.meta.dir, "../../..");
const SRC_DIR = path.join(PACKAGE_DIR, "src");

/** Marked external so the build succeeds and the test can name the import chain. */
const SERVER_ONLY_PACKAGES = [
  "drizzle-orm",
  "drizzle-orm/*",
  "pg",
  "pg/*",
  "@aws-sdk/*",
  "@modelcontextprotocol/*",
  "@scarn/api",
  "@scarn/api/*",
  "@scarn/identity",
  "@scarn/identity/*",
  "@scarn/observability",
  "@scarn/observability/*",
  "@scarn/worker",
  "@scarn/worker/*",
  "@scarn/local-dev",
  "@scarn/local-dev/*",
];
const SERVER_ONLY_LAYER = /(^|\/)(application|infra)\//;

const NODE_BUILTINS = new Set(builtinModules);

/** Bun's browser target leaves ESM imports of builtins external instead of failing, so they are checked here. */
const isNodeBuiltin = (specifier: string) =>
  specifier.startsWith("node:") ||
  specifier.startsWith("bun:") ||
  specifier === "bun" ||
  NODE_BUILTINS.has(specifier.split("/")[0] ?? "");

const isServerOnly = (specifier: string) =>
  isNodeBuiltin(specifier) ||
  SERVER_ONLY_PACKAGES.some((pattern) =>
    pattern.endsWith("/*")
      ? specifier.startsWith(pattern.slice(0, -1))
      : specifier === pattern,
  );

const contractEntrypoints = () =>
  [...new Glob("**/contracts/**/*.ts").scanSync(SRC_DIR)]
    .filter((file) => !file.endsWith(".test.ts"))
    .map((file) => path.join(SRC_DIR, file));

type Graph = {
  importers: Map<string, string>;
  serverImports: { file: string; specifier: string }[];
  files: string[];
};

const readGraph = (
  inputs: Record<
    string,
    { imports: { path: string; original?: string; external?: boolean }[] }
  >,
): Graph => {
  const absolute = (file: string) => path.resolve(PACKAGE_DIR, file);
  const importers = new Map<string, string>();
  const serverImports: Graph["serverImports"] = [];
  for (const [file, input] of Object.entries(inputs)) {
    const from = absolute(file);
    for (const imported of input.imports) {
      const specifier = imported.original ?? imported.path;
      if (imported.external || isNodeBuiltin(imported.path)) {
        if (isServerOnly(specifier) || isNodeBuiltin(imported.path)) {
          serverImports.push({ file: from, specifier });
        }
        continue;
      }
      const to = absolute(imported.path);
      if (!importers.has(to)) importers.set(to, from);
    }
  }
  return { importers, serverImports, files: Object.keys(inputs).map(absolute) };
};

const describeFile = (file: string) =>
  file.startsWith(SRC_DIR) ? path.relative(SRC_DIR, file) : file;

const chainFromContract = (
  file: string,
  importers: Map<string, string>,
  entrypoints: Set<string>,
) => {
  const chain = [file];
  let current = file;
  while (!entrypoints.has(current)) {
    const importer = importers.get(current);
    if (importer === undefined || chain.includes(importer)) break;
    chain.unshift(importer);
    current = importer;
  }
  return chain.map(describeFile);
};

const report = (offender: string, chain: string[]) =>
  [
    offender,
    ...chain.map((file, index) => `${index === 0 ? "  " : "  -> "}${file}`),
  ].join("\n");

const isInServerOnlyLayer = (file: string) =>
  file.startsWith(SRC_DIR) &&
  SERVER_ONLY_LAYER.test(path.relative(SRC_DIR, file));

/** One line per file, so a file importing drizzle five times reports once. */
const groupByFile = (imports: Graph["serverImports"]) => {
  const byFile = new Map<string, Set<string>>();
  for (const { file, specifier } of imports) {
    byFile.set(file, (byFile.get(file) ?? new Set()).add(specifier));
  }
  return [...byFile].map(([file, specifiers]) => ({
    file,
    specifiers: [...specifiers].sort(),
  }));
};

describe("core contracts", () => {
  test("bundle for the browser without server-only code", async () => {
    const entrypoints = contractEntrypoints();
    expect(entrypoints.length).toBeGreaterThan(0);

    const result = await Bun.build({
      entrypoints,
      root: PACKAGE_DIR,
      target: "browser",
      external: SERVER_ONLY_PACKAGES,
      metafile: true,
      throw: false,
    });
    const buildErrors = result.logs.map(String);
    expect(buildErrors, buildErrors.join("\n")).toEqual([]);
    expect(result.success).toBe(true);

    const graph = readGraph(result.metafile?.inputs ?? {});
    const entrypointSet = new Set(entrypoints);
    const chainTo = (file: string) =>
      chainFromContract(file, graph.importers, entrypointSet);
    const firstLayerFiles = graph.files.filter(
      (file) =>
        isInServerOnlyLayer(file) &&
        !isInServerOnlyLayer(graph.importers.get(file) ?? ""),
    );
    const violations = [
      ...firstLayerFiles.map((file) =>
        report("reaches application/ or infra/:", chainTo(file)),
      ),
      ...groupByFile(graph.serverImports).map(({ file, specifiers }) =>
        report(`imports ${specifiers.join(", ")}:`, chainTo(file)),
      ),
    ];

    expect(violations, violations.join("\n\n")).toEqual([]);
  });
});

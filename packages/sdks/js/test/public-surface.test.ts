/**
 * Snapshots the names every published `@scarn/sdk` route exports, built the
 * way `script/publish.ts` builds them. A change to the public surface shows up
 * as a diff to that route's snapshot; update it with `bun test -u` only when
 * the change is intended.
 */
import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { type PackageJson, publishedExports } from "../script/package-with-dist-exports";

type Entry = { import: string; types: string };

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const outDir = resolve(projectRoot, "node_modules/.cache/public-surface");
const pkg = JSON.parse(readFileSync(join(projectRoot, "package.json"), "utf8")) as PackageJson;
const published = new Map(
  Object.entries(publishedExports(pkg) as Record<string, Entry>).map(
    ([route, entry]): [string, Entry] => [
      route,
      { import: built(entry.import), types: built(entry.types) },
    ],
  ),
);
const routes = [...published.keys()].sort();

function built(file: string) {
  return resolve(outDir, relative("./dist", file));
}

function entry(route: string): Entry {
  const found = published.get(route);
  if (!found) throw new Error(`${route} is not published`);
  return found;
}

function specifierFor(route: string) {
  return route === "." ? "@scarn/sdk" : `@scarn/sdk/${route.slice(2)}`;
}

let program: ts.Program;

beforeAll(async () => {
  const build = Bun.spawn(["bun", "run", "script/build.ts", outDir], {
    cwd: projectRoot,
    stdout: "ignore",
    stderr: "pipe",
  });
  const output = await new Response(build.stderr).text();
  expect(await build.exited, output).toBe(0);

  program = ts.createProgram(
    routes.map((route) => entry(route).types),
    {
      noEmit: true,
      skipLibCheck: true,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      target: ts.ScriptTarget.ESNext,
      types: [],
      baseUrl: outDir,
      paths: Object.fromEntries(
        routes.map((route) => [specifierFor(route), [entry(route).types]]),
      ),
    },
  );
}, 120_000);

function typeExports(route: string) {
  const checker = program.getTypeChecker();
  const file = program.getSourceFile(entry(route).types);
  if (!file) throw new Error(`no declarations for ${route}`);
  const moduleSymbol = checker.getSymbolAtLocation(file);
  if (!moduleSymbol) return [];
  return checker.getExportsOfModule(moduleSymbol).map((symbol) => symbol.getName());
}

describe("published surface", () => {
  test.each(routes)("%s", async (route) => {
    const module = (await import(entry(route).import)) as Record<string, unknown>;
    const values = Object.keys(module).sort();
    const valueNames = new Set(values);
    const types = typeExports(route)
      .filter((name) => !valueNames.has(name))
      .sort();
    expect({ values, types }).toMatchSnapshot();
  });
});

function packageImports(file: ts.SourceFile) {
  return file.statements.flatMap((statement) => {
    const specifier =
      (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier)
        ? statement.moduleSpecifier.text
        : undefined;
    return specifier ? [specifier] : [];
  });
}

function importTypeSpecifiers(file: ts.SourceFile) {
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      found.push(node.argument.literal.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

test("published declarations import only published routes by package name", () => {
  const allowed = new Set(routes.map(specifierFor));
  const seen = new Set<string>();
  const offenders: string[] = [];
  const queue = routes.map((route) => entry(route).types);

  for (let path = queue.pop(); path !== undefined; path = queue.pop()) {
    if (seen.has(path)) continue;
    seen.add(path);
    const file = program.getSourceFile(path);
    if (!file) continue;
    for (const specifier of [...packageImports(file), ...importTypeSpecifiers(file)]) {
      if (specifier.startsWith(".")) {
        queue.push(resolve(dirname(path), specifier.replace(/\.js$/u, "")) + ".d.ts");
        queue.push(resolve(dirname(path), specifier.replace(/\.js$/u, ""), "index.d.ts"));
      } else if (/^@scarn\/sdk(\/|$)/u.test(specifier) && !allowed.has(specifier)) {
        offenders.push(`${relative(outDir, path)} imports ${specifier}`);
      }
    }
  }

  expect(offenders).toEqual([]);
});

test("published declarations type-check under NodeNext resolution", () => {
  const nodeNext = ts.createProgram(
    routes.map((route) => entry(route).types),
    {
      noEmit: true,
      skipLibCheck: false,
      strict: true,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      target: ts.ScriptTarget.ES2022,
      types: ["node"],
    },
  );
  const publishedFiles = nodeNext
    .getSourceFiles()
    .filter((file) => file.fileName.startsWith(outDir));
  expect(publishedFiles.length).toBeGreaterThanOrEqual(routes.length);

  // Checking file by file skips third-party declarations, which are slow to check.
  const errors = publishedFiles
    .flatMap((file) => [
      ...nodeNext.getSyntacticDiagnostics(file),
      ...nodeNext.getSemanticDiagnostics(file),
    ])
    .map(
      (diagnostic) =>
        `${relative(outDir, diagnostic.file?.fileName ?? "")}: TS${String(diagnostic.code)} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`,
    );

  expect(errors).toEqual([]);
}, 120_000);

const jsImport =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])([^"'\n]+)\1/gu;

test("published modules import only published routes by package name", () => {
  const allowed = new Set(routes.map(specifierFor));
  const seen = new Set<string>();
  const offenders: string[] = [];
  const queue = routes.map((route) => entry(route).import);

  for (let path = queue.pop(); path !== undefined; path = queue.pop()) {
    if (seen.has(path)) continue;
    seen.add(path);
    for (const [, , specifier] of readFileSync(path, "utf8").matchAll(jsImport)) {
      if (specifier === undefined) continue;
      if (specifier.startsWith(".")) {
        queue.push(resolve(dirname(path), specifier));
      } else if (/^@scarn\/sdk(\/|$)/u.test(specifier) && !allowed.has(specifier)) {
        offenders.push(`${relative(outDir, path)} imports ${specifier}`);
      }
    }
  }

  expect(seen.size).toBeGreaterThan(routes.length);
  expect(offenders).toEqual([]);
});

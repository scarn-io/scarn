/**
 * Rewrites relative module specifiers in emitted `.d.ts` files to explicit
 * `.js` paths (`./client` → `./client.js`, `..` → `../index.js`), so the
 * published declarations resolve under `moduleResolution: node16/nodenext`
 * as well as `bundler`. The source keeps extensionless imports. Specifiers
 * are found with the TypeScript parser, so imports inside doc comments
 * (`@example`) stay as written.
 */
import { existsSync, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";

function isFile(path: string) {
  return existsSync(path) && statSync(path).isFile();
}

function resolveSpecifier(fromFile: string, specifier: string): string {
  if (/\.(?:js|mjs|cjs|json)$/u.test(specifier)) {
    return specifier;
  }
  const base = specifier.replace(/\/+$/u, "");
  const target = resolve(dirname(fromFile), base);
  if (isFile(`${target}.d.ts`)) {
    return `${base}.js`;
  }
  if (isFile(join(target, "index.d.ts"))) {
    return `${base}/index.js`;
  }
  throw new Error(
    `Cannot resolve "${specifier}" in ${fromFile} to an emitted declaration`,
  );
}

function moduleSpecifierOf(node: ts.Node): ts.StringLiteralLike | undefined {
  if (
    (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
    node.moduleSpecifier &&
    ts.isStringLiteralLike(node.moduleSpecifier)
  ) {
    return node.moduleSpecifier;
  }
  if (
    ts.isImportTypeNode(node) &&
    ts.isLiteralTypeNode(node.argument) &&
    ts.isStringLiteralLike(node.argument.literal)
  ) {
    return node.argument.literal;
  }
  if (ts.isModuleDeclaration(node) && ts.isStringLiteralLike(node.name)) {
    return node.name;
  }
  return undefined;
}

/** Returns the declaration text with every relative specifier made explicit. */
export function rewriteDeclarationImports(
  fromFile: string,
  text: string,
): string {
  const source = ts.createSourceFile(fromFile, text, ts.ScriptTarget.Latest);
  const edits: { start: number; end: number; value: string }[] = [];
  const visit = (node: ts.Node) => {
    const literal = moduleSpecifierOf(node);
    if (literal && /^\.\.?(?:\/|$)/u.test(literal.text)) {
      const value = resolveSpecifier(fromFile, literal.text);
      if (value !== literal.text) {
        edits.push({
          start: literal.getStart(source) + 1,
          end: literal.getEnd() - 1,
          value,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return edits
    .sort((a, b) => b.start - a.start)
    .reduce(
      (acc, edit) =>
        acc.slice(0, edit.start) + edit.value + acc.slice(edit.end),
      text,
    );
}

async function declarationFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".d.ts"))
    .map((entry) => join(entry.parentPath, entry.name));
}

/** Rewrites every `.d.ts` under `distDir` in place. */
export async function fixDeclarationImports(distDir: string) {
  for (const file of await declarationFiles(distDir)) {
    const text = await Bun.file(file).text();
    const rewritten = rewriteDeclarationImports(file, text);
    if (rewritten !== text) {
      await Bun.write(file, rewritten);
    }
  }
}

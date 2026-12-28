/**
 * Writes `.pipeline-assets-typecheck/`: a throwaway project holding everything
 * the `pipeline-designer` agent is told to copy, so `bun run typecheck` can
 * compile it.
 *
 * The default pipeline, the health check catalog's examples and the
 * `AUTHORING.md` snippets are TEXT assets, so the normal typecheck never sees
 * them and an SDK signature change would silently rot them. This project
 * compiles them against the real SDK source under the same compiler options
 * the user's `.scarn/pipeline-builder/` directory uses.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PIPELINE_BUILDER_TSCONFIG } from "@scarn/worker";
import {
  DEFAULT_PIPELINE_TEMPLATE,
  HEALTH_CHECK_CATALOG_EXAMPLES,
  PIPELINE_AUTHORING_REFERENCE,
} from "../src/lib/design-agent-assets";
import {
  extractCompilableSnippets,
  writeHarnessTsconfig,
  writeSnippetFixtures,
} from "../test/template-harness";

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const OUT_DIR = resolve(import.meta.dir, "../.pipeline-assets-typecheck");

rmSync(OUT_DIR, { recursive: true, force: true });
mkdirSync(OUT_DIR, { recursive: true });

writeFileSync(
  join(OUT_DIR, `${DEFAULT_PIPELINE_TEMPLATE.name}.ts`),
  DEFAULT_PIPELINE_TEMPLATE.source,
  "utf-8",
);

for (const example of HEALTH_CHECK_CATALOG_EXAMPLES) {
  writeFileSync(
    join(OUT_DIR, `health-check-${example.id}.ts`),
    example.source,
    "utf-8",
  );
}

writeSnippetFixtures(OUT_DIR);

const snippets = extractCompilableSnippets(PIPELINE_AUTHORING_REFERENCE);
if (snippets.length < 3) {
  throw new Error(
    `Expected AUTHORING.md to hold at least 3 compilable snippets, found ${String(snippets.length)}.`,
  );
}
const connectorFiles: string[] = [];
snippets.forEach((snippet, index) => {
  const named = /^\/\/ ([a-z0-9-]+\.ts)\n/u.exec(snippet)?.[1];
  if (named === undefined) {
    writeFileSync(
      join(OUT_DIR, `snippet-${String(index)}.ts`),
      snippet,
      "utf-8",
    );
    return;
  }
  const stem = `snippet-${String(index)}-${named.replace(/\.ts$/u, "")}`;
  connectorFiles.push(stem);
  writeFileSync(join(OUT_DIR, `${stem}.ts`), snippet, "utf-8");
});
writeFileSync(
  join(OUT_DIR, "connectors.ts"),
  connectorFiles
    .filter((stem) => stem.endsWith("-connectors"))
    .map((stem) => `export * from "./${stem}";\n`)
    .join(""),
  "utf-8",
);

writeHarnessTsconfig({
  dir: OUT_DIR,
  repoRoot: REPO_ROOT,
  tsconfig: PIPELINE_BUILDER_TSCONFIG,
});

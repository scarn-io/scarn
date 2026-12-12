// The built documents (`<key>.json` and `<key>.automation.json`, written by
// `scarn pipelines build`) in a
// pipeline-builder directory: pipeline documents (an object with `nodes`)
// and automation documents (`kind: "automation"`). Offline, like
// `collect-definitions.ts`, so a bad file fails a push before its first write.

import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";

/** JSON files in the builder directory that are tooling config, not documents. */
const NON_PIPELINE_JSON = new Set([
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "jsconfig.json",
  "deno.json",
]);

const automationDocumentSchema = z.looseObject({
  kind: z.literal("automation"),
});
const pipelineDocumentSchema = z.looseObject({ nodes: z.unknown() });
const documentHeaderSchema = z.object({
  key: z.string().min(1),
  title: z.string().optional(),
});

export type BuiltDocumentKind = "pipeline" | "automation";

export type PipelineDocumentFile = {
  /** The file name, relative to the builder directory. */
  readonly file: string;
  readonly key: string;
  readonly title: string | undefined;
  /** The parsed document, sent to the server as-is. */
  readonly document: Record<string, unknown>;
};

export type BuiltDocumentFile = PipelineDocumentFile & {
  readonly kind: BuiltDocumentKind;
};

function documentKind(
  // eslint-disable-next-line local/no-unknown-parameter-type -- any parsed JSON
  value: unknown,
): BuiltDocumentKind | undefined {
  if (automationDocumentSchema.safeParse(value).success) return "automation";
  if (pipelineDocumentSchema.safeParse(value).success) return "pipeline";
  return undefined;
}

/**
 * Every `.json` file in `dir` that holds a pipeline or automation document,
 * sorted by file name. Other JSON is skipped. Throws on a file that isn't
 * valid JSON, a document without a `key`, or two documents of one kind with
 * one `key`. A pipeline and an automation may share a key (a setup's do):
 * pipelines live in `<key>.json`, automations in `<key>.automation.json` (or
 * a legacy `<key>.json`); the kind is read from the content.
 */
export function collectBuiltDocuments(dir: string): BuiltDocumentFile[] {
  const absDir = resolve(dir);
  const files = readdirSync(absDir)
    .filter((file) => file.endsWith(".json") && !NON_PIPELINE_JSON.has(file))
    .sort();

  const collected: BuiltDocumentFile[] = [];
  const byKey = new Map<string, BuiltDocumentFile>();
  for (const file of files) {
    const parsed: unknown = parseJsonFile(join(absDir, file), file);
    const kind = documentKind(parsed);
    if (kind === undefined) continue;
    const document = parsed as Record<string, unknown>;

    const header = documentHeaderSchema.safeParse(document);
    if (!header.success) {
      throw new Error(
        `${file} has no "key": every ${kind} document names the ${kind} it publishes to.`,
      );
    }
    const { key, title } = header.data;
    const existing = byKey.get(`${kind}:${key}`);
    if (existing) {
      throw new Error(
        `${existing.file} and ${file} are both ${kind} "${key}". Delete the stale one and build again.`,
      );
    }
    const entry = { file, kind, key, title, document };
    byKey.set(`${kind}:${key}`, entry);
    collected.push(entry);
  }
  return collected;
}

function withoutKind(file: BuiltDocumentFile): PipelineDocumentFile {
  return {
    file: file.file,
    key: file.key,
    title: file.title,
    document: file.document,
  };
}

/** The pipeline documents in `dir` (see `collectBuiltDocuments`). */
export function collectPipelineDocuments(dir: string): PipelineDocumentFile[] {
  return collectBuiltDocuments(dir)
    .filter((file) => file.kind === "pipeline")
    .map(withoutKind);
}

/** The automation documents in `dir` (see `collectBuiltDocuments`). */
export function collectAutomationDocuments(
  dir: string,
): PipelineDocumentFile[] {
  return collectBuiltDocuments(dir)
    .filter((file) => file.kind === "automation")
    .map(withoutKind);
}

function parseJsonFile(path: string, file: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(
      `${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

/**
 * Renders the `.ts` module that sets up a library entry in a project: it
 * builds the entry from `@scarn/sdk/library` with the given options and base
 * key, exports each built step under its own name (so push collects them and
 * the worker finds code steps by file), exports the built documents as
 * `pipeline` / `automation`, and default-exports the pipeline, else the
 * automation (so `scarn pipelines build` compiles it to `<base key>.json`).
 *
 * Pure: returns file contents, never touches the filesystem. Options are
 * written as a JSON literal, so quotes, backticks and `${` in a value can't
 * break the file. The entry is built first, so invalid options or base keys
 * throw here rather than in the written file.
 */
import * as scarnLibrary from "@scarn/sdk/library";
import {
  buildLibraryEntry,
  libraryCatalog,
  libraryEntryRef,
  type LibraryEntry,
} from "@scarn/sdk/library";
import { ScarnError } from "@scarn/sdk";

const LIBRARY_NAMESPACE = "scarnLibrary";
const RESERVED_NAMES = [LIBRARY_NAMESPACE, "built", "pipeline", "automation"];

export type RenderedFile = { readonly path: string; readonly contents: string };

export type RenderLibrarySetupInput = {
  /** The entry's ref, e.g. `scarn/wayfinder`. */
  readonly entryRef: string;
  /** The SDK/CLI version named in the provenance header. */
  readonly resolvedVersion: string;
  readonly baseKey: string;
  /** Raw options, validated by building the entry. */
  readonly options: unknown;
};

export class RenderError extends ScarnError {
  constructor(message: string) {
    super("RENDER_FAILED", message);
    this.name = "RenderError";
  }
}

/** `wayfinder-plan` → `wayfinderPlan`: the export name of a step. */
export function exportNameOf(key: string): string {
  const name = key
    .split(/[^A-Za-z0-9]+/u)
    .filter((part) => part !== "")
    .map((part, index) =>
      index === 0 ? part : `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`,
    )
    .join("");
  return /^[A-Za-z_$]/u.test(name) ? name : `_${name}`;
}

function findEntry(entryRef: string): LibraryEntry {
  const entry = libraryCatalog.find((e) => libraryEntryRef(e) === entryRef);
  if (entry === undefined) {
    throw new RenderError(`Unknown library entry "${entryRef}".`);
  }
  return entry;
}

/** The name `@scarn/sdk/library` exports `entry` under. */
function entryExportName(entry: LibraryEntry): string {
  const found = Object.entries(scarnLibrary).find(
    ([, value]) => value === entry,
  );
  if (found === undefined) {
    throw new RenderError(
      `Library entry "${libraryEntryRef(entry)}" isn't exported by @scarn/sdk/library.`,
    );
  }
  return found[0];
}

export function renderLibrarySetup(input: RenderLibrarySetupInput): {
  files: RenderedFile[];
} {
  const entry = findEntry(input.entryRef);
  const { baseKey, options } = input;
  const build = buildLibraryEntry(entry, { options, baseKey });
  const documents = (["pipeline", "automation"] as const).filter(
    (kind) => build[kind] !== undefined,
  );
  const defaultDocument = documents[0];
  if (defaultDocument === undefined) {
    throw new RenderError(
      `Library entry "${input.entryRef}" builds no pipeline or automation.`,
    );
  }

  const stepNames = build.steps.map((step) => exportNameOf(step.key));
  const taken = new Set(RESERVED_NAMES);
  for (const name of stepNames) {
    if (taken.has(name)) {
      throw new RenderError(
        `Library entry "${input.entryRef}" as "${baseKey}": two exports would be named "${name}".`,
      );
    }
    taken.add(name);
  }

  const optionsLiteral = JSON.stringify(options ?? {}, null, 2).replaceAll(
    "\n",
    "\n  ",
  );
  const contents = [
    `// Created from the ${JSON.stringify(input.entryRef)} library entry (scarn ${input.resolvedVersion}).`,
    `import * as ${LIBRARY_NAMESPACE} from "@scarn/sdk/library";`,
    "",
    `const built = ${LIBRARY_NAMESPACE}.buildLibraryEntry(${LIBRARY_NAMESPACE}.${entryExportName(entry)}, {`,
    `  baseKey: ${JSON.stringify(baseKey)},`,
    `  options: ${optionsLiteral},`,
    "});",
    "",
    ...(stepNames.length > 0
      ? [`export const [${stepNames.join(", ")}] = built.steps;`]
      : []),
    ...documents.map((kind) => `export const ${kind} = built.${kind};`),
    `export default ${defaultDocument};`,
    "",
  ].join("\n");
  return { files: [{ path: `${baseKey}.ts`, contents }] };
}

/**
 * Renders the `.ts` module the studio's Use writes for a library entry, via
 * `@scarn/shared-core/render`'s `renderLibrarySetup`. Throws when the options
 * or base key are invalid, or when the entry builds neither a pipeline nor an
 * automation. A setup's module exports both; the build writes both.
 */
import {
  buildLibraryEntry,
  libraryEntryRef,
  type LibraryEntry,
} from "@scarn/sdk/library";
import { RenderError, renderLibrarySetup } from "@scarn/shared-core/render";
import { libraryBuildKind } from "./list-library-entries";

export { exportNameOf } from "@scarn/shared-core/render";

export type RenderLibraryEntryModuleOptions = {
  /** The CLI version named in the provenance header. */
  cliVersion: string;
  /** The entry's `defaultBaseKey` when omitted. */
  baseKey?: string;
  /** Raw options; the entry's `exampleOptions` when omitted. */
  options?: unknown;
};

export function renderLibraryEntryModule(
  entry: LibraryEntry,
  input: RenderLibraryEntryModuleOptions,
): string {
  const baseKey = input.baseKey ?? entry.defaultBaseKey;
  const options = input.options ?? entry.exampleOptions;
  if (libraryBuildKind(buildLibraryEntry(entry, { options, baseKey })) === null) {
    throw new RenderError(
      `Library entry "${libraryEntryRef(entry)}" must build a pipeline or an automation.`,
    );
  }
  const { files } = renderLibrarySetup({
    entryRef: libraryEntryRef(entry),
    resolvedVersion: input.cliVersion,
    baseKey,
    options,
  });
  const [file] = files;
  if (file === undefined) {
    throw new RenderError(
      `Library entry "${libraryEntryRef(entry)}" rendered no file.`,
    );
  }
  return file.contents;
}

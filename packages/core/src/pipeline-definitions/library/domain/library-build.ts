/**
 * Running a library entry's `build` on a member's input: the base key and
 * options checked as install and a builder pick both need them, and a
 * build that throws reported as invalid options.
 */
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import { CoreValidationError } from "@scarn/core/lib/errors";
import {
  buildLibraryEntry,
  LIBRARY_KEY_PATTERN,
  libraryEntryRef,
  type LibraryBuild,
  type LibraryEntry,
} from "@scarn/sdk/library";
import { LibraryOptionsInvalidError } from "@scarn/core/pipeline-definitions/setup/domain/setup-install-errors";

/** Throws `SETUP_BASE_KEY_INVALID` unless `baseKey` is a valid key. */
export const assertLibraryBaseKey = (baseKey: string): void => {
  if (!LIBRARY_KEY_PATTERN.test(baseKey)) {
    throw new CoreValidationError(
      `Base key "${baseKey}" must be lowercase letters, digits and -, starting with a letter or digit`,
      "SETUP_BASE_KEY_INVALID",
      { baseKey },
    );
  }
};

/** The options parsed by the entry's schema; throws `LIBRARY_OPTIONS_INVALID` with its issues. */
export const parseLibraryOptions = (
  entry: LibraryEntry,
  options: AnyJsonValue,
): AnyJsonValue => {
  const parsed = entry.options.safeParse(options);
  if (!parsed.success) {
    throw new LibraryOptionsInvalidError(
      libraryEntryRef(entry),
      parsed.error.issues.map((issue) => ({
        path: issue.path.map(String).join("."),
        message: issue.message,
      })),
    );
  }
  return parsed.data as AnyJsonValue;
};

/** The entry built with parsed options; a build that throws is `LIBRARY_OPTIONS_INVALID`. */
export const runLibraryBuild = (
  entry: LibraryEntry,
  options: AnyJsonValue,
  baseKey: string,
): LibraryBuild => {
  try {
    return buildLibraryEntry(entry, { options, baseKey });
  } catch (error) {
    throw new LibraryOptionsInvalidError(libraryEntryRef(entry), [
      {
        path: "",
        message: error instanceof Error ? error.message : String(error),
      },
    ]);
  }
};

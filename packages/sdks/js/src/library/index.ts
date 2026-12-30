/**
 * `@scarn/sdk/library`: library entries, ready-made bundles of steps and a
 * pipeline or automation that a project installs under a base key, and
 * `libraryCatalog`, every entry the SDK ships.
 */
import type { LibraryEntry } from "./define-library-entry";
import { bugReproEntry } from "./entries/bug-repro";
import { ciTriageEntry } from "./entries/ci-triage";
import { errorRootCauseEntry } from "./entries/error-root-cause";
import { githubCiEntry } from "./entries/github-ci";
import { githubImportEntry } from "./entries/github-import";
import { jiraImportEntry } from "./entries/jira-import";
import { wayfinderEntry } from "./entries/wayfinder";
import { webReproPlaywrightEntry } from "./entries/web-repro-playwright";

export {
  buildLibraryEntry,
  defineLibraryEntry,
  LIBRARY_KEY_PATTERN,
  libraryBuildStepCatalog,
  libraryEntryRef,
  libraryStepKey,
  type LibraryBuild,
  type LibraryBuildContext,
  type LibraryEntry,
  type LibraryEntryConfig,
} from "./define-library-entry";
export {
  stepPackageFactory,
  type StepPackageFactory,
} from "./package-factory";
export {
  bugReproEntry,
  ciTriageEntry,
  errorRootCauseEntry,
  githubCiEntry,
  githubImportEntry,
  jiraImportEntry,
  wayfinderEntry,
  webReproPlaywrightEntry,
};

/** Every entry the SDK ships; starters first, in the order the builder lists them. */
export const libraryCatalog: readonly LibraryEntry[] = [
  bugReproEntry,
  errorRootCauseEntry,
  ciTriageEntry,
  wayfinderEntry,
  webReproPlaywrightEntry,
  jiraImportEntry,
  githubImportEntry,
  githubCiEntry,
];

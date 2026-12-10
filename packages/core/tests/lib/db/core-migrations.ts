/**
 * Reads `packages/core/drizzle` for tests that replay a data migration.
 * Statements are found by their content, not their folder name, so a test
 * keeps working when a branch's migrations are squashed into one.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const CORE_MIGRATIONS = join(import.meta.dir, "../../../drizzle");

/** Core's migration folders, oldest first. */
export const coreMigrationFolders = (): string[] =>
  readdirSync(CORE_MIGRATIONS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

/** A migration's statements, split on `--> statement-breakpoint`. */
export const migrationStatements = (folder: string): string[] =>
  readFileSync(join(CORE_MIGRATIONS, folder, "migration.sql"), "utf8")
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);

export type FoundMigrationStatement = {
  /** The migrations before the one holding the statement. */
  earlierFolders: string[];
  folder: string;
  statements: string[];
  /** The index in `statements` of the first statement including the marker. */
  index: number;
};

/** The migration holding the first statement that includes `marker`. */
export const findMigrationStatement = (
  marker: string,
): FoundMigrationStatement => {
  const folders = coreMigrationFolders();
  for (const [position, folder] of folders.entries()) {
    const statements = migrationStatements(folder);
    const index = statements.findIndex((statement) =>
      statement.includes(marker),
    );
    if (index !== -1) {
      return {
        earlierFolders: folders.slice(0, position),
        folder,
        statements,
        index,
      };
    }
  }
  throw new Error(`No core migration statement includes ${marker}`);
};

/**
 * For each of `fragments`, in that order, the one statement including it in
 * the migration holding `marker`.
 */
export const migrationStatementsIncluding = (
  marker: string,
  fragments: string[],
): string[] => {
  const { folder, statements } = findMigrationStatement(marker);
  return fragments.map((fragment) => {
    const matches = statements.filter((statement) =>
      statement.includes(fragment),
    );
    if (matches.length !== 1) {
      throw new Error(
        `${String(matches.length)} statements of ${folder} include ${fragment}`,
      );
    }
    return matches[0] ?? "";
  });
};

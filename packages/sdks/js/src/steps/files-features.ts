/**
 * `Features.files.*`: one files grant per feature, naming a folder of the
 * project's Files a step may use: the folder and everything below it. A code
 * step uses them through `context.files`; an agent step through the Scarn
 * files tools, and its run's prompt lists them. Re-exported through
 * `Features`.
 */
import { GRANT } from "../brands";
import { filesGrantsCover, isProjectFolderPath } from "./files-limits";
import type {
  AnyStepFeature,
  FilesGrant,
  Grant,
  StepFeature,
} from "./step-features";
import { grantSentence } from "./work-item-features";
import { AuthoringError } from "../pipelines/errors";

/** A feature that grants a files action under one folder. */
export type FilesFeature<TGrant extends FilesGrant = FilesGrant> = StepFeature<
  Record<never, never>,
  TGrant
> & { readonly [GRANT]: TGrant };

type FilesGrantOf<TAction extends FilesGrant["action"]> = {
  readonly resource: "files";
  readonly action: TAction;
  readonly path: string;
};

/**
 * A `saveOutputs` rule: when a run succeeds, its outputs matching the glob
 * `from` are copied into the Files folder `to`.
 */
export type SaveOutputsRule = { readonly from: string; readonly to: string };

/** `Features.files.saveOutputs`: grants nothing; the step's write grant covers `to`. */
export type SaveOutputsFeature = StepFeature<Record<never, never>> & {
  readonly _saveOutputs: SaveOutputsRule;
};

function assertSaveOutputsRule({ from, to }: SaveOutputsRule): void {
  const call = `Features.files.saveOutputs({ from: ${JSON.stringify(from)}, to: ${JSON.stringify(to)} })`;
  if (
    from.length === 0 ||
    from.startsWith("/") ||
    from
      .split("/")
      .some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new AuthoringError(
      "STEP_FILES_PATH_INVALID",
      `${call}: from is a glob relative to the step's outputs, such as report/** or *.html, with no empty, '.' or '..' segments.`,
    );
  }
  if (!isProjectFolderPath(to)) {
    throw new AuthoringError(
      "STEP_FILES_PATH_INVALID",
      `${call}: to is '/' or a folder path such as /reports, outside /runs.`,
    );
  }
}

function assertGrantPath(action: FilesGrant["action"], path: string): void {
  if (!isProjectFolderPath(path)) {
    throw new AuthoringError(
      "STEP_FILES_PATH_INVALID",
      `Features.files.${action}({ path: ${JSON.stringify(path)} }): a files grant's path is '/' or a folder path such as /reports, outside /runs.`,
    );
  }
}

/**
 * Files grants. Each covers a folder and everything below it (`/reports`
 * covers `/reports/a.html`, not `/reports-old/a.html`). `read` gives
 * `list`, `stat` and the reads; `write` adds `write`, creating new files
 * only unless `overwrite` is set; `delete` adds `delete` and `move`, and
 * implies `write` with `overwrite`. Every call also needs the claiming
 * user's `files:read` or `files:write` on the project.
 */
export const files = {
  read: ({ path }: { path: string }): FilesFeature<FilesGrantOf<"read">> => {
    assertGrantPath("read", path);
    return {
      [GRANT]: { resource: "files", action: "read", path },
      _promptAddition: "",
    };
  },
  /**
   * Implies `read` under the same folder. Without `overwrite: true` a write
   * only creates files: replacing one fails with `FILES_ALREADY_EXISTS`.
   */
  write: ({
    path,
    overwrite,
  }: {
    path: string;
    overwrite?: boolean;
  }): FilesFeature<
    FilesGrantOf<"write"> & { readonly overwrite?: boolean }
  > => {
    assertGrantPath("write", path);
    return {
      [GRANT]: {
        resource: "files",
        action: "write",
        path,
        ...(overwrite === undefined ? {} : { overwrite }),
      },
      _promptAddition: "",
    };
  },
  /**
   * When a run of the step succeeds, copies its outputs matching the glob
   * `from` (relative to the outputs; `*` within a segment, `**` across
   * segments) into the folder `to`, each keeping its path below the glob's
   * fixed prefix: `report/**` saves `report/a/b.html` as `to/a/b.html`.
   * Needs a `Features.files.write` (or `delete`) grant covering `to`; it
   * replaces existing files only when that grant has `overwrite`. When the
   * save fails, the run fails with `Scarn.FilesSaveFailed`.
   */
  saveOutputs: (rule: { from: string; to: string }): SaveOutputsFeature => {
    assertSaveOutputsRule(rule);
    return {
      _saveOutputs: { from: rule.from, to: rule.to },
      _promptAddition: "",
    };
  },
  /** Implies `write` with `overwrite` under the same folder. */
  delete: ({
    path,
  }: {
    path: string;
  }): FilesFeature<FilesGrantOf<"delete">> => {
    assertGrantPath("delete", path);
    return {
      [GRANT]: { resource: "files", action: "delete", path },
      _promptAddition: "",
    };
  },
} as const;

/**
 * The `saveOutputs` rules among `features`, each checked against `grants`:
 * a files write grant must cover its `to`.
 */
export function collectSaveOutputs(
  stepKey: string,
  features: readonly AnyStepFeature[],
  grants: readonly Grant[],
): SaveOutputsRule[] {
  const filesGrants = grants.filter(
    (grant): grant is FilesGrant => grant.resource === "files",
  );
  const rules: SaveOutputsRule[] = [];
  for (const feature of features) {
    if (!("_saveOutputs" in feature)) continue;
    const rule = (feature as SaveOutputsFeature)._saveOutputs;
    if (!filesGrantsCover(filesGrants, "write", rule.to)) {
      throw new AuthoringError(
        "STEP_FILES_GRANT_MISSING",
        `Step "${stepKey}": Features.files.saveOutputs({ to: ${JSON.stringify(rule.to)} }) needs a files write grant covering ${JSON.stringify(rule.to)}. Add Features.files.write({ path }) for that folder or one above it.`,
      );
    }
    rules.push({ from: rule.from, to: rule.to });
  }
  return rules;
}

const FILES_READ_TOOLS =
  "Use `scarn-files-list` and `scarn-files-read` to read them, and `scarn-files-download` to copy a file into your worktree for shell tools.";

const FILES_WRITE_TOOL = "Use `scarn-files-write` to write a file.";

const FILES_OVERWRITE_TEXT =
  "To replace a file that exists, read it first and pass the `ifRevision` you got from reading it to `scarn-files-write`; without it a write only creates new files.";

const FILES_DELETE_TOOLS =
  "Use `scarn-files-move` and `scarn-files-delete` to move and delete files.";

/**
 * The "Project files" prompt section for an agent's files grants: each
 * folder and what the agent may do there, and the Scarn files tools those
 * grants allow; null when it holds none.
 */
export function filesPrompt(grants: readonly FilesGrant[]): string | null {
  if (grants.length === 0) return null;
  const writes = grants.some((grant) => grant.action !== "read");
  const overwrites = grants.some(
    (grant) =>
      grant.action === "delete" ||
      (grant.action === "write" && grant.overwrite === true),
  );
  const deletes = grants.some((grant) => grant.action === "delete");
  return [
    "## Project files",
    "",
    "You may use the project's Files under these folders, each with everything below it:",
    ...grants.map((grant) => `- ${grantSentence(grant)}`),
    "",
    [
      FILES_READ_TOOLS,
      ...(writes ? [FILES_WRITE_TOOL] : []),
      ...(overwrites ? [FILES_OVERWRITE_TEXT] : []),
      ...(deletes ? [FILES_DELETE_TOOLS] : []),
    ].join(" "),
    ...(writes
      ? ["", "A write is kept at once, whether your run succeeds or fails."]
      : []),
  ].join("\n");
}

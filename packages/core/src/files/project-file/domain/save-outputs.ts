import { compileArtifactGlob } from "@scarn/core/notifications/comment-artifacts/domain/match-artifact-glob";
import { CoreValidationError } from "@scarn/core/lib/errors";
import { filesGrantsCover, type FilesGrant } from "./files-actor";
import {
  joinPath,
  parseProjectFolderPath,
  type ProjectFilePath,
} from "../contracts/project-file-path";
import {
  type SaveOutputsRule,
  WILDCARD,
} from "../contracts/save-outputs-rules";

/** The part of `from` a matched output's saved path drops: up to and including the last `/` before the first wildcard. */
export const saveOutputsFixedPrefix = (from: string): string => {
  const segments = from.split("/");
  const wildcardAt = segments.findIndex((segment) => WILDCARD.test(segment));
  const fixed =
    wildcardAt === -1 ? segments.slice(0, -1) : segments.slice(0, wildcardAt);
  return fixed.length === 0 ? "" : `${fixed.join("/")}/`;
};

/**
 * Where `rule` saves the output at `relativeStorePath`, or null when the
 * output doesn't match `from`.
 */
export const saveOutputsPath = (
  rule: SaveOutputsRule,
  relativeStorePath: string,
): ProjectFilePath | null => {
  if (!compileArtifactGlob(rule.from).test(relativeStorePath)) {
    return null;
  }
  const prefix = saveOutputsFixedPrefix(rule.from);
  return joinPath(
    parseProjectFolderPath(rule.to),
    relativeStorePath.slice(prefix.length),
  );
};

/**
 * Refuses `rules` whose `to` no files write grant in `grants` covers, so a
 * step can't declare a save it may never make.
 */
export const assertSaveOutputsGranted = (
  rules: readonly SaveOutputsRule[],
  grants: readonly FilesGrant[],
): void => {
  const ungranted = rules.filter(
    (rule) => !filesGrantsCover(grants, "write", rule.to),
  );
  if (ungranted.length > 0) {
    throw new CoreValidationError(
      `saveOutputs needs a files write grant covering ${ungranted.map((rule) => JSON.stringify(rule.to)).join(", ")}: add Features.files.write({ path }) for that folder or one above it`,
      "STEP_DEFINITION_SAVE_OUTPUTS_UNGRANTED",
      { to: ungranted.map((rule) => rule.to) },
    );
  }
};

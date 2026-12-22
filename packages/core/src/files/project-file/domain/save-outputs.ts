import { z } from "zod";
import { compileArtifactGlob } from "@scarn/core/notifications/comment-artifacts/domain/match-artifact-glob";
import { CoreValidationError } from "@scarn/core/lib/errors";
import { filesGrantsCover, type FilesGrant } from "./files-actor";
import {
  joinPath,
  parseProjectFolderPath,
  type ProjectFilePath,
} from "./project-file-path";

/**
 * A step's `saveOutputs` rule (ADR 0037, `Features.files.saveOutputs`):
 * when a run of the step succeeds, its outputs whose run-relative path
 * matches the glob `from` are copied into the folder `to` of the project's
 * Files. `*` matches within a segment, `?` one character and `**` any
 * number of segments. A matched output keeps its path below the glob's
 * fixed prefix (the segments before the first wildcard, or the folder of a
 * pattern with none): `report/**` saves `report/a/b.html` as `to/a/b.html`.
 * The step needs a files write grant covering `to`; it replaces existing
 * files only when that grant has `overwrite`.
 */
export type SaveOutputsRule = { from: string; to: string };

const WILDCARD = /[*?]/;

const fromPatternProblem = (from: string): string | null => {
  if (from.length === 0) return "must not be empty";
  if (from.startsWith("/"))
    return "is relative to the step's outputs, so it must not start with '/'";
  if (
    from
      .split("/")
      .some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    return "must not have empty, '.' or '..' segments";
  }
  return null;
};

export const saveOutputsRuleSchema = z.object({
  from: z
    .string()
    .max(512)
    .superRefine((from, context) => {
      const problem = fromPatternProblem(from);
      if (problem !== null) {
        context.addIssue({
          code: "custom",
          message: `saveOutputs from ${problem}`,
        });
      }
    }),
  to: z.string().refine(
    (to) => {
      try {
        parseProjectFolderPath(to);
        return true;
      } catch {
        return false;
      }
    },
    {
      message:
        "saveOutputs to must be '/' or a folder path such as /reports, outside /runs",
    },
  ),
});

export const saveOutputsRulesSchema = z.array(saveOutputsRuleSchema).max(20);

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

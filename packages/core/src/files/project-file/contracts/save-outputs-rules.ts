import { z } from "zod";
import { parseProjectFolderPath } from "./project-file-path";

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

export const WILDCARD = /[*?]/;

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

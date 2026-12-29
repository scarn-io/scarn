import type { z } from "zod";
import { CoreError } from "@scarn/core/lib/errors";
import { jsonPointer } from "@scarn/shared-core/pipelines";
import type { ValidationError } from "@scarn/shared-core/pipelines";
import type {
  DefinitionIssue,
  DefinitionKind,
} from "../contracts/definition-batch-contracts";

/** Which item an issue is about, and where the checked part sits inside it. */
export type IssueTarget = {
  kind: DefinitionKind;
  key: string;
  /** Pointer segments from the item to the part that was checked. */
  at?: readonly (string | number)[];
};

const pointer = (
  target: IssueTarget,
  path: readonly PropertyKey[] = [],
): string =>
  jsonPointer(
    [...(target.at ?? []), ...path].map((segment) =>
      typeof segment === "number" ? segment : String(segment),
    ),
  );

/** One issue per zod issue, all with `code`. */
export const zodIssues = (
  target: IssueTarget,
  error: z.ZodError,
  code: string,
): DefinitionIssue[] =>
  error.issues.map((issue) => ({
    kind: target.kind,
    key: target.key,
    path: pointer(target, issue.path),
    code,
    message: issue.message,
  }));

/** One issue per validator error, all with the publish route's `code`. */
export const validatorIssues = (
  target: IssueTarget,
  errors: readonly ValidationError[],
  code: string,
): DefinitionIssue[] =>
  errors.map((error) => ({
    kind: target.kind,
    key: target.key,
    path: `${pointer(target)}${error.path}`,
    code,
    message:
      error.hint === undefined
        ? error.message
        : `${error.message}. ${error.hint}`,
  }));

/**
 * The issues a publish refusal stands for: one per validator error it
 * carries in `meta.errors`, or the refusal itself.
 */
export const refusalIssues = (
  target: IssueTarget,
  error: CoreError,
): DefinitionIssue[] => {
  const errors = error.meta?.["errors"];
  if (Array.isArray(errors) && errors.length > 0) {
    return validatorIssues(target, errors as ValidationError[], error.code);
  }
  return [
    {
      kind: target.kind,
      key: target.key,
      path: pointer(target),
      code: error.code,
      message: error.message,
    },
  ];
};

/**
 * Runs a check that throws a publish refusal (a `CoreError` below 500) and
 * turns the refusal into issues. Anything else is rethrown.
 */
export const issuesOfThrown = async <T>(
  target: IssueTarget,
  check: () => Promise<T>,
): Promise<
  { ok: true; value: T } | { ok: false; issues: DefinitionIssue[] }
> => {
  try {
    return { ok: true, value: await check() };
  } catch (error) {
    if (error instanceof CoreError && error.status < 500) {
      return { ok: false, issues: refusalIssues(target, error) };
    }
    throw error;
  }
};

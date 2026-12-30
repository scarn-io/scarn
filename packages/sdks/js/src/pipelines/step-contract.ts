/**
 * What a pipeline document needs to know about the steps it uses. A copy of
 * `@scarn/shared-core/pipelines`' (the SDK imports no workspace package);
 * `packages/shared-core/tests/pipelines/sdk-copies.test.ts` runs both on the
 * same cases.
 */
import type { JsonSchema } from "../json";

/** What the validator needs to know about a step definition. */
export type StepContract = {
  inputSchema: JsonSchema;
  /** null: a conversation step, whose result is `CONVERSATION_RESULT_SCHEMA`. */
  resultSchema: JsonSchema | null;
  /** Error names the step declares, which `retry.on` and `catch.on` may use. */
  errors: readonly string[];
  /** Whether the step changes something outside the run: see `stepHasSideEffects`. */
  sideEffects: boolean;
};

export type StepCatalog = Readonly<Record<string, StepContract>>;

/**
 * Whether a step changes something outside its run: it holds a grant that
 * writes (any action other than `read`), or its repo is `readWrite`. A
 * missing `repo` is the repo default, which is `readWrite`. MCP tools aren't
 * counted: a step definition can't tell a write tool from a read one.
 */
export function stepHasSideEffects(step: {
  readonly grants?: readonly { readonly action: string }[] | null | undefined;
  readonly repo?:
    { readonly mode: "readOnly" | "readWrite" | "commit" } | null | undefined;
}): boolean {
  return (
    (step.repo?.mode ?? "readWrite") === "readWrite" ||
    (step.grants ?? []).some((grant) => grant.action !== "read")
  );
}

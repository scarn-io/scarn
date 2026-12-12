import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { AnyJsonObject, AnyJsonValue } from "@scarn/core/common/contracts/json";
import { canonicalJson } from "@scarn/core/lib/canonical-json";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import type { LibraryEntry } from "@scarn/sdk/library";
import type { SetupEntity } from "../domain/setup-entity";
import {
  SetupOptionsStaleError,
  SetupRebuildBreaksDependentsError,
  type SetupAction,
  type SetupDependentBreak,
} from "../domain/setup-rebuild-errors";
import { findSetupDependents, type SetupDependentsDeps } from "./setup-dependents";
import type { SetupKeyRef } from "./setup-repo";

/** The schemas a step's next version would have. */
export type NextStepSchemas = {
  key: string;
  inputSchemaJson: AnyJsonObject;
  resultSchemaJson: AnyJsonObject | null;
};

/** What a rebuild or Save would do to the keys a setup owns now. */
export type SetupRebuildPlan = {
  /** The keys the setup owns now (`owned_until` null). */
  ownedKeys: readonly SetupKeyRef[];
  /** Owned keys the rebuild archives. */
  archivedKeys: readonly SetupKeyRef[];
  /** The steps it writes; an owned step not listed (nor archived) is unchanged. */
  nextSteps: readonly NextStepSchemas[];
};

export type SetupRebuildGuardDeps = SetupDependentsDeps & {
  stepDefinitionRepo: Pick<StepDefinitionRepo, "listLatestActiveByKeys">;
};

/**
 * The stored options parsed by the entry's options schema at the version
 * a rebuild builds with; throws 422 `SETUP_OPTIONS_STALE` ("Reconfigure
 * first", setups-and-library decision 22) when they no longer pass.
 */
export const parseStoredSetupOptions = (
  setup: Pick<SetupEntity, "id" | "key" | "kind">,
  entry: LibraryEntry,
  options: AnyJsonValue,
  version: string,
): AnyJsonValue => {
  const parsed = entry.options.safeParse(options);
  if (!parsed.success) {
    throw new SetupOptionsStaleError(
      setup,
      version,
      parsed.error.issues.map((issue) => ({
        path: issue.path.map(String).join("."),
        message: issue.message,
      })),
    );
  }
  return parsed.data as AnyJsonValue;
};

const refId = (ref: SetupKeyRef) => `${ref.definitionKind}:${ref.key}`;

const schemaOf = (step: {
  inputSchemaJson: AnyJsonObject;
  resultSchemaJson: AnyJsonObject | null;
}) =>
  canonicalJson({
    input: step.inputSchemaJson,
    result: step.resultSchemaJson,
  });

/**
 * The second rebuild guard (decision 22): throws 409
 * `SETUP_REBUILD_BREAKS_DEPENDENTS`, naming each dependent, when a
 * definition outside the setup uses a step whose input or result schema
 * the plan changes, or a key the plan archives. Writes nothing; call it
 * before the rebuild's first write, in its transaction.
 */
export const assertSetupRebuildKeepsDependents = async (
  setup: Pick<SetupEntity, "id" | "key" | "kind" | "projectId">,
  action: SetupAction,
  plan: SetupRebuildPlan,
  deps: SetupRebuildGuardDeps,
  tx: DbExecutor,
): Promise<void> => {
  const dependents = await findSetupDependents(
    setup.projectId,
    setup.id,
    plan.ownedKeys,
    deps,
    tx,
  );
  if (dependents.length === 0) return;
  const archived = new Set(plan.archivedKeys.map(refId));
  const nextByKey = new Map(plan.nextSteps.map((step) => [step.key, step]));
  const usedStepKeys = [
    ...new Set(
      dependents
        .filter((each) => each.uses.definitionKind === "step")
        .map((each) => each.uses.key),
    ),
  ];
  const current = new Map(
    (
      await deps.stepDefinitionRepo.listLatestActiveByKeys(
        setup.projectId,
        usedStepKeys,
        tx,
      )
    ).map((step) => [step.key, step]),
  );
  const breaks: SetupDependentBreak[] = [];
  for (const dependent of dependents) {
    if (archived.has(refId(dependent.uses))) {
      breaks.push({ ...dependent, reason: "archived" });
      continue;
    }
    if (dependent.uses.definitionKind !== "step") continue;
    const next = nextByKey.get(dependent.uses.key);
    const now = current.get(dependent.uses.key);
    if (next && now && schemaOf(next) !== schemaOf(now)) {
      breaks.push({ ...dependent, reason: "schema_changed" });
    }
  }
  if (breaks.length > 0) {
    throw new SetupRebuildBreaksDependentsError(setup, action, breaks);
  }
};

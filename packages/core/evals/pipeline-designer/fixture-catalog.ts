/**
 * The project the designer eval runs against: what is active before the
 * designer drafts anything. It is the three starters, saved as they ship, so
 * the runner can seed a real project with the same content (open each
 * starter's builder session, then Save) and the grader can check a draft
 * against it without a database.
 */
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import type { AutomationScope } from "@scarn/sdk/contracts/automation-document";
import type { StarterStepDefinition } from "@scarn/core/pipeline-definitions/starters/domain/starter";
import { STARTERS } from "@scarn/core/pipeline-definitions/starters/domain/starters";

/** An active step definition of the fixture project, at version 1. */
export type FixtureStep = StarterStepDefinition;

export type FixtureCatalog = {
  key: string;
  /** Starters the runner saves into the eval project to reproduce it. */
  starterKeys: readonly string[];
  steps: ReadonlyMap<string, FixtureStep>;
  /** Active pipeline documents by key, each at version 1. */
  pipelines: ReadonlyMap<string, AnyJsonObject>;
  /** Active automation documents by key, each at version 1. */
  automations: ReadonlyMap<string, AnyJsonObject & { scope: AutomationScope }>;
};

const startersCatalog = (): FixtureCatalog => ({
  key: "starters",
  starterKeys: STARTERS.map((starter) => starter.key),
  steps: new Map(
    STARTERS.flatMap((starter) => starter.steps).map((step) => [
      step.key,
      step,
    ]),
  ),
  pipelines: new Map(
    STARTERS.map((starter) => [
      starter.pipeline.key,
      starter.pipeline as unknown as AnyJsonObject,
    ]),
  ),
  automations: new Map(
    STARTERS.flatMap((starter) =>
      starter.automation
        ? [
            [
              starter.automation.key,
              starter.automation as unknown as AnyJsonObject & {
                scope: AutomationScope;
              },
            ] as const,
          ]
        : [],
    ),
  ),
});

/** Every fixture catalog a case may name, by key. */
export const FIXTURE_CATALOGS: ReadonlyMap<string, FixtureCatalog> = new Map([
  ["starters", startersCatalog()],
]);

export const fixtureCatalog = (key: string): FixtureCatalog => {
  const catalog = FIXTURE_CATALOGS.get(key);
  if (!catalog) throw new Error(`Unknown fixture catalog '${key}'`);
  return catalog;
};

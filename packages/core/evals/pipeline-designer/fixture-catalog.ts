/**
 * The project the designer eval runs against: what is active before the
 * designer drafts anything. It is the library's starters (their pipeline
 * and automation keyed by their base key), saved as their
 * builder sessions open, so the runner can seed a real project with the
 * same content (open each entry's builder session, then Save) and the
 * grader can check a draft against it without a database.
 */
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import type { AutomationScope } from "@scarn/sdk/contracts/automation-document";
import { libraryCatalog, libraryEntryRef } from "@scarn/sdk/library";
import type { BuilderStepDefinitionContract } from "@scarn/core/pipeline-definitions/builder/contracts/builder-bundle-contracts";
import { defaultLibraryBundle } from "@scarn/core/pipeline-definitions/library/domain/library-bundle";

/** An active step definition of the fixture project, at version 1. */
export type FixtureStep = BuilderStepDefinitionContract;

export type FixtureCatalog = {
  key: string;
  /** Library entries the runner saves into the eval project to reproduce it. */
  entryRefs: readonly string[];
  steps: ReadonlyMap<string, FixtureStep>;
  /** Active pipeline documents by key, each at version 1. */
  pipelines: ReadonlyMap<string, AnyJsonObject>;
  /** Active automation documents by key, each at version 1. */
  automations: ReadonlyMap<string, AnyJsonObject & { scope: AutomationScope }>;
};

const startersCatalog = (): FixtureCatalog => {
  const entries = libraryCatalog.filter((entry) =>
    entry.tags.includes("starter"),
  );
  const bundles = entries.map((entry) => ({
    key: entry.defaultBaseKey,
    ...defaultLibraryBundle(entry),
  }));
  return {
    key: "starters",
    entryRefs: entries.map(libraryEntryRef),
    steps: new Map(
      bundles
        .flatMap((bundle) => bundle.steps)
        .map(({ base, ...step }) => {
          void base;
          return [step.key, step] as const;
        }),
    ),
    pipelines: new Map(
      bundles.flatMap((bundle) =>
        bundle.pipeline
          ? [[bundle.key, bundle.pipeline.document] as const]
          : [],
      ),
    ),
    automations: new Map(
      bundles.flatMap((bundle) =>
        bundle.automation
          ? [
              [
                bundle.key,
                bundle.automation.document as AnyJsonObject & {
                  scope: AutomationScope;
                },
              ] as const,
            ]
          : [],
      ),
    ),
  };
};

/** Every fixture catalog a case may name, by key. */
export const FIXTURE_CATALOGS: ReadonlyMap<string, FixtureCatalog> = new Map([
  ["starters", startersCatalog()],
]);

export const fixtureCatalog = (key: string): FixtureCatalog => {
  const catalog = FIXTURE_CATALOGS.get(key);
  if (!catalog) throw new Error(`Unknown fixture catalog '${key}'`);
  return catalog;
};

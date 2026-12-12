/**
 * Renaming a clashing part of a builder bundle carries its new key to every
 * reference: pipeline nodes and automation targets for a step, automation
 * targets and sub-pipeline routes for a pipeline, attach targets for an
 * automation.
 */
import { describe, expect, test } from "bun:test";
import { bugReproEntry } from "@scarn/sdk/library";
import { defaultLibraryBundle } from "@scarn/core/pipeline-definitions/library/domain/library-bundle";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import { renameBundleKey, type BuilderBundle } from "./rename-bundle-key";

const bugRepro = (): BuilderBundle => {
  const { steps, pipeline, automation } = defaultLibraryBundle(bugReproEntry);
  if (!pipeline) throw new Error("No bug-repro pipeline");
  return {
    steps: steps.map(({ base, ...step }) => {
      void base;
      return step;
    }),
    pipeline: pipeline.document,
    automation: automation?.document ?? null,
  };
};

const node = (bundle: BuilderBundle, id: string) =>
  (bundle.pipeline["nodes"] as Record<string, AnyJsonObject>)[id];

const firstRoute = (automation: AnyJsonObject | null) => {
  const rules = (automation?.["rules"] ?? []) as AnyJsonObject[];
  const next = rules[0]?.["next"] as { routes: AnyJsonObject[] } | undefined;
  return next?.routes[0];
};

describe("renameBundleKey", () => {
  test("a pipeline rename follows into the automation that starts it", () => {
    const bundle = bugRepro();

    const renamed = renameBundleKey(
      bundle,
      "pipeline",
      "bug-repro",
      "bug-repro-2",
    );

    expect(renamed.pipeline["key"]).toBe("bug-repro-2");
    expect(firstRoute(renamed.automation)?.["to"]).toBe("bug-repro-2");
    expect(bundle.pipeline["key"]).toBe("bug-repro");
    expect(firstRoute(bundle.automation)?.["to"]).toBe("bug-repro");
  });

  test("a pipeline rename follows sub-pipeline routes", () => {
    const bundle = bugRepro();
    const review = node(bundle, "review");
    const pipeline = structuredClone(bundle.pipeline);
    (pipeline["nodes"] as Record<string, AnyJsonObject>)["review"] = {
      ...review,
      next: {
        routes: [{ to: "fix", pipeline: "bug-repro" }],
        otherwise: { to: "skipped" },
      },
    };

    const renamed = renameBundleKey(
      { ...bundle, pipeline },
      "pipeline",
      "bug-repro",
      "other",
    );

    const next = node(renamed, "review")?.["next"] as {
      routes: AnyJsonObject[];
    };
    expect(next.routes[0]?.["pipeline"]).toBe("other");
  });

  test("a step rename follows the pipeline nodes that run it", () => {
    const bundle = bugRepro();

    const renamed = renameBundleKey(
      bundle,
      "step",
      "bug-repro-propose-bug-fix",
      "propose-fix",
    );

    expect(renamed.steps.map((step) => step.key)).toContain("propose-fix");
    expect(renamed.steps.map((step) => step.key)).not.toContain(
      "bug-repro-propose-bug-fix",
    );
    expect(node(renamed, "fix")?.["step"]).toBe("propose-fix");
    expect(node(renamed, "quality")?.["step"]).toBe("bug-repro-evaluate-bug-report");
    expect(node(bundle, "fix")?.["step"]).toBe("bug-repro-propose-bug-fix");
  });

  test("an automation rename changes only its key", () => {
    const bundle = bugRepro();

    const renamed = renameBundleKey(
      bundle,
      "automation",
      "bug-repro",
      "bug-repro-2",
    );

    expect(renamed.automation?.["key"]).toBe("bug-repro-2");
    expect(renamed.pipeline).toEqual(bundle.pipeline);
    expect(firstRoute(renamed.automation)).toEqual(
      firstRoute(bundle.automation),
    );
  });
});

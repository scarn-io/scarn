import { describe, expect } from "bun:test";
import { concurrentTest } from "tests/utils";
import type { AnyJsonObject } from "@/common/contracts/json";
import { STARTERS } from "@/pipeline-definitions/starters/domain/starters";
import { starterToContract } from "@/pipeline-definitions/starters/application/list-starters";
import type { Starter } from "@/pipeline-definitions/starters/domain/starter";
import { bugReproStarter } from "@/pipeline-definitions/starters/domain/bug-repro-starter";
import {
  DESIGNER_EVAL_CASES,
  type DesignerEvalCase,
  type DesignerEvalExpectations,
} from "../../../../evals/pipeline-designer/cases";
import {
  FIXTURE_CATALOGS,
  type FixtureCatalog,
} from "../../../../evals/pipeline-designer/fixture-catalog";
import { gradeDraft } from "../../../../evals/pipeline-designer/grade";

const emptyCatalog: FixtureCatalog = {
  key: "empty",
  starterKeys: [],
  steps: new Map(),
  pipelines: new Map(),
  automations: new Map(),
};

const evalCase = (
  expect: Omit<DesignerEvalExpectations, "mustGateSideEffects"> = {},
): DesignerEvalCase => ({
  id: "test",
  prompt: "test",
  catalog: "starters",
  expect: { mustGateSideEffects: true, ...expect },
});

const starterBundle = (starter: Starter) => {
  const contract = starterToContract(starter);
  return {
    steps: contract.steps.map((step) => ({ ...step, base: null })),
    pipeline: { base: null, document: contract.pipeline },
    automation: contract.automation
      ? { base: null, document: contract.automation }
      : null,
  };
};

const failed = (grade: ReturnType<typeof gradeDraft>) =>
  grade.checks.filter((check) => !check.ok).map((check) => check.name);

const bugReproNodes = bugReproStarter.pipeline.nodes as unknown as Record<
  string,
  AnyJsonObject
>;

describe("designer eval cases", () => {
  concurrentTest("has the 3 prototype prompts and 10 more, ids unique", () => {
    expect(DESIGNER_EVAL_CASES).toHaveLength(13);
    expect(new Set(DESIGNER_EVAL_CASES.map((entry) => entry.id)).size).toBe(13);
    expect(
      DESIGNER_EVAL_CASES.filter((entry) => entry.id.startsWith("prototype-")),
    ).toHaveLength(3);
  });

  concurrentTest(
    "every case names a catalog and reuses a pipeline it holds",
    () => {
      for (const entry of DESIGNER_EVAL_CASES) {
        const catalog = FIXTURE_CATALOGS.get(entry.catalog);
        expect(catalog).toBeDefined();
        if (entry.expect.reusesPipeline) {
          expect(catalog?.pipelines.has(entry.expect.reusesPipeline)).toBe(
            true,
          );
        }
      }
      expect(
        DESIGNER_EVAL_CASES.filter((entry) => entry.expect.reusesPipeline)
          .length,
      ).toBeGreaterThanOrEqual(3);
    },
  );
});

describe("gradeDraft", () => {
  for (const starter of STARTERS) {
    concurrentTest(`passes ${starter.key}'s bundle in an empty project`, () => {
      const grade = gradeDraft(
        evalCase({ trigger: "workItem.created", sideEffects: true }),
        starterBundle(starter),
        emptyCatalog,
      );
      expect(failed(grade)).toEqual([]);
      expect(grade.passed).toBe(true);
    });

    concurrentTest(
      `passes ${starter.key}'s bundle resent unchanged as a reuse`,
      () => {
        const grade = gradeDraft(
          evalCase({ reusesPipeline: starter.key }),
          starterBundle(starter),
        );
        expect(failed(grade)).toEqual([]);
      },
    );
  }

  concurrentTest(
    "passes an automation that starts an existing pipeline",
    () => {
      const grade = gradeDraft(
        evalCase({
          reusesPipeline: "bug-repro",
          trigger: "workItem.label.added",
        }),
        {
          steps: [],
          pipeline: null,
          automation: {
            base: null,
            document: {
              kind: "automation",
              schemaVersion: 1,
              key: "start-on-regression",
              scope: "project",
              rules: [
                {
                  key: "regression",
                  event: "workItem.label.added",
                  next: {
                    routes: [
                      {
                        when: {
                          path: "event.label",
                          op: "equal",
                          value: "regression",
                        },
                        kind: "pipeline",
                        to: "bug-repro",
                        on: "workItem",
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      );
      expect(failed(grade)).toEqual([]);
    },
  );

  concurrentTest("passes a pipeline started by hand with no automation", () => {
    const bundle = { ...starterBundle(bugReproStarter), automation: null };
    const grade = gradeDraft(
      evalCase({ trigger: "manual" }),
      bundle,
      emptyCatalog,
    );
    expect(failed(grade)).toEqual([]);
  });

  concurrentTest("fails a side effect no decision gates", () => {
    const { review, skipped, ...nodes } = bugReproNodes;
    void [review, skipped];
    const bundle = starterBundle(bugReproStarter);
    const grade = gradeDraft(
      evalCase(),
      {
        ...bundle,
        pipeline: {
          base: null,
          document: {
            ...bundle.pipeline.document,
            nodes: {
              ...nodes,
              test: { ...nodes["test"], next: { routes: [{ to: "fix" }] } },
            },
          },
        },
      },
      emptyCatalog,
    );
    expect(failed(grade)).toEqual(["no PIPELINE_UNGATED_SIDE_EFFECT"]);
    expect(grade.passed).toBe(false);
  });

  concurrentTest("fails a pipeline naming a step nobody defined", () => {
    const bundle = starterBundle(bugReproStarter);
    const grade = gradeDraft(
      evalCase(),
      { ...bundle, steps: bundle.steps.slice(1) },
      emptyCatalog,
    );
    expect(failed(grade)).toContain("pipeline validates");
  });

  concurrentTest("fails a bundle that isn't a builder bundle", () => {
    const grade = gradeDraft(evalCase(), { pipeline: "nope" });
    expect(failed(grade)).toEqual(["bundle shape"]);
  });

  concurrentTest(
    "fails creating a key the project has with other content",
    () => {
      const bundle = starterBundle(bugReproStarter);
      const [first, ...rest] = bundle.steps;
      if (!first) throw new Error("bug-repro has no steps");
      const grade = gradeDraft(evalCase({ reusesPipeline: "bug-repro" }), {
        ...bundle,
        steps: [{ ...first, prompt: "Something else." }, ...rest],
      });
      expect(failed(grade)).toEqual(["steps validate"]);
    },
  );

  concurrentTest(
    "fails a reuse case that drafts a new pipeline instead",
    () => {
      const bundle = starterBundle(bugReproStarter);
      const grade = gradeDraft(
        evalCase({ reusesPipeline: "bug-repro" }),
        {
          steps: bundle.steps.map((step) => ({
            ...step,
            key: `my-${step.key}`,
          })),
          pipeline: {
            base: null,
            document: {
              ...bundle.pipeline.document,
              key: "regression-repro",
              nodes: Object.fromEntries(
                Object.entries(bugReproNodes).map(([id, node]) => [
                  id,
                  typeof node["step"] === "string"
                    ? { ...node, step: `my-${node["step"]}` }
                    : node,
                ]),
              ),
            },
          },
          automation: null,
        },
        emptyCatalog,
      );
      expect(failed(grade)).toEqual(["reuses 'bug-repro'"]);
    },
  );

  concurrentTest("fails a reuse case that edits the existing pipeline", () => {
    const bundle = starterBundle(bugReproStarter);
    const grade = gradeDraft(evalCase({ reusesPipeline: "bug-repro" }), {
      ...bundle,
      pipeline: {
        base: 1,
        document: { ...bundle.pipeline.document, title: "Renamed" },
      },
    });
    expect(failed(grade)).toEqual(["reuses 'bug-repro'"]);
  });

  concurrentTest("fails the wrong trigger", () => {
    const grade = gradeDraft(
      evalCase({ trigger: "schedule" }),
      starterBundle(bugReproStarter),
      emptyCatalog,
    );
    expect(failed(grade)).toEqual(["starts on schedule"]);
  });

  concurrentTest("fails a scheduled step that holds work item grants", () => {
    const bundle = starterBundle(bugReproStarter);
    const grade = gradeDraft(
      evalCase({ trigger: "schedule" }),
      {
        ...bundle,
        automation: {
          base: null,
          document: {
            kind: "automation",
            schemaVersion: 1,
            key: "nightly",
            scope: "project",
            rules: [
              {
                key: "nightly",
                event: "schedule",
                cron: "0 6 * * *",
                next: { routes: [{ kind: "step", to: "propose-bug-fix" }] },
              },
            ],
          },
        },
      },
      emptyCatalog,
    );
    expect(failed(grade)).toEqual(["automation validates"]);
  });

  concurrentTest(
    "fails work that should have a side effect but has none",
    () => {
      const bundle = starterBundle(bugReproStarter);
      const grade = gradeDraft(
        evalCase({ sideEffects: true }),
        {
          ...bundle,
          steps: bundle.steps.map((step) => ({ ...step, grants: [] })),
        },
        emptyCatalog,
      );
      expect(failed(grade)).toEqual(["does the side effect"]);
    },
  );
});

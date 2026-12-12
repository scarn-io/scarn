import { describe, expect } from "bun:test";
import { concurrentTest } from "tests/utils";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { STARTERS } from "@/pipeline-definitions/starters/domain/starters";
import { starterToContract } from "@/pipeline-definitions/starters/application/list-starters";
import { validateStarter } from "@/pipeline-definitions/starters/application/validate-starter";
import { upsertStepDefinitionInputSchema } from "@/pipeline-definitions/step-definition/contracts/step-definition-contracts";
import { starterSchema } from "@/pipeline-definitions/starters/contracts/starter-contracts";
import { starterStepCatalog } from "@/pipeline-definitions/starters/domain/starter";
import { validatePipeline } from "@scarn/shared-core/pipelines";

const projectId = parseUuidV7("0196917c-532c-75aa-b7d5-0a84b71a1f10");

describe("starters", () => {
  concurrentTest("ships the three launch starters", () => {
    expect(STARTERS.map((starter) => starter.key)).toEqual([
      "bug-repro",
      "error-root-cause",
      "ci-triage",
    ]);
  });

  for (const starter of STARTERS) {
    describe(starter.key, () => {
      concurrentTest("its pipeline and automation validate", () => {
        expect(validateStarter(starter)).toEqual({
          pipeline: [],
          automation: [],
        });
      });

      concurrentTest("its pipeline has no warnings", () => {
        const result = validatePipeline(
          starter.pipeline,
          starterStepCatalog(starter),
        );
        expect(result.warnings).toEqual([]);
      });

      concurrentTest("every step is user_defined", () => {
        expect(starter.steps.length).toBeGreaterThan(0);
        for (const step of starter.steps) {
          expect(step.kind).toBe("user_defined");
        }
      });

      concurrentTest("every step the pipeline uses is one it brings", () => {
        const keys = new Set(starter.steps.map((step) => step.key));
        for (const node of Object.values(starter.pipeline.nodes)) {
          if (node.kind === "step") {
            expect(keys.has(node.step)).toBe(true);
          }
        }
      });

      concurrentTest(
        "its resolved steps are valid step definition upserts",
        () => {
          const contract = starterSchema.parse(starterToContract(starter));
          for (const step of contract.steps) {
            const parsed = upsertStepDefinitionInputSchema.safeParse({
              ...step,
              projectId,
            });
            expect(parsed.error).toBeUndefined();
          }
        },
      );
    });
  }
});

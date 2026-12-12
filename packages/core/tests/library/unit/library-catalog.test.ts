import { describe, expect } from "bun:test";
import { concurrentTest } from "tests/utils";
import type { JsonSchema } from "@scarn/sdk/contracts/pipeline-document";
import {
  buildLibraryEntry,
  libraryBuildStepCatalog,
  libraryCatalog,
  libraryEntryRef,
  type LibraryBuild,
} from "@scarn/sdk/library";
import { validateAutomation } from "@scarn/shared-core/automations";
import { validatePipeline } from "@scarn/shared-core/pipelines";

/** Validates a build on its own, the way a setup's install would see it. */
function validateBuild(build: LibraryBuild) {
  const steps = libraryBuildStepCatalog(build);
  const pipeline =
    build.pipeline === undefined
      ? undefined
      : validatePipeline(build.pipeline.document, steps);
  const automation =
    build.automation === undefined
      ? undefined
      : validateAutomation(build.automation.document, {
          steps,
          pipelines: new Map<string, JsonSchema | undefined>(
            build.pipeline === undefined
              ? []
              : [[build.pipeline.key, build.pipeline.document.inputSchema]],
          ),
          automations: new Map([
            [build.automation.key, build.automation.scope],
          ]),
        });
  return { pipeline, automation };
}

describe("libraryCatalog", () => {
  for (const entry of libraryCatalog) {
    describe(libraryEntryRef(entry), () => {
      const build = (baseKey?: string) =>
        buildLibraryEntry(entry, {
          options: entry.exampleOptions,
          ...(baseKey === undefined ? {} : { baseKey }),
        });

      concurrentTest("its example build validates", () => {
        for (const baseKey of [undefined, "acme"]) {
          const { pipeline, automation } = validateBuild(build(baseKey));
          expect(pipeline?.errors ?? []).toEqual([]);
          expect(automation?.errors ?? []).toEqual([]);
        }
      });

      if (entry.tags.includes("starter")) {
        concurrentTest("as a starter, its pipeline has no warnings", () => {
          const { pipeline } = validateBuild(build());
          expect(pipeline).toBeDefined();
          expect(pipeline?.warnings).toEqual([]);
        });

        concurrentTest("as a starter, it brings agent steps only", () => {
          for (const step of build().steps) {
            expect(step.kind).toBe("user_defined");
          }
        });
      }
    });
  }
});

import { createHash } from "node:crypto";
import { canonicalJson } from "@scarn/core/lib/canonical-json";
import type { StepDefinitionEntity } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";
import { stepContent } from "@scarn/core/pipeline-definitions/step-definition/domain/step-content";
import type { PipelineGraphVersionEntity } from "@scarn/core/pipeline-definitions/pipeline-graph/domain/pipeline-graph-version-entity";
import type { AutomationVersionEntity } from "@scarn/core/pipeline-definitions/automation/domain/automation-version-entity";

/** One item of a build, by what decides its behaviour. */
export type BuildHashItem = {
  kind: "step" | "pipeline" | "automation";
  key: string;
  contentHash: string;
};

/**
 * A **build hash** (setups-and-library decision 33): sha256 over a build's
 * items' `(kind, key, contentHash)`, sorted, so the same items in any order
 * hash the same and changing any item changes it.
 */
export const buildHash = (items: readonly BuildHashItem[]): string =>
  createHash("sha256")
    .update(
      canonicalJson(
        items
          .map(({ kind, key, contentHash }) => [kind, key, contentHash])
          .sort((left, right) =>
            left.join("\u0000").localeCompare(right.join("\u0000")),
          ),
      ),
    )
    .digest("hex");

/** A step version's content hash: sha256 of its canonical content. */
export const stepContentHash = (step: StepDefinitionEntity): string =>
  createHash("sha256").update(stepContent(step)).digest("hex");

/**
 * A pipeline version's document hash: sha256 of its canonical document. Its
 * `contentHash` also covers the step rows it pins, so the same build saved
 * again as new step rows (a Restore) would hash differently; the document
 * names its steps by key and their content is hashed on its own.
 */
export const pipelineDocumentHash = (
  pipeline: PipelineGraphVersionEntity,
): string =>
  createHash("sha256")
    .update(canonicalJson(pipeline.definitionJson))
    .digest("hex");

/**
 * The build hash of the versions a draft holds, by content: each step's
 * content, the pipeline's document and the automation's `contentHash` (a
 * hash of its document). A library pick records it for the draft it saved;
 * Save computes it from the session's latest drafts to find the pick they
 * are the build of, so Restoring a pick's draft matches it again.
 */
export const draftBuildHash = (versions: {
  steps: readonly StepDefinitionEntity[];
  pipeline: PipelineGraphVersionEntity | null;
  automation: AutomationVersionEntity | null;
}): string =>
  buildHash([
    ...versions.steps.map((step) => ({
      kind: "step" as const,
      key: step.key,
      contentHash: stepContentHash(step),
    })),
    ...(versions.pipeline
      ? [
          {
            kind: "pipeline" as const,
            key: versions.pipeline.definitionJson.key,
            contentHash: pipelineDocumentHash(versions.pipeline),
          },
        ]
      : []),
    ...(versions.automation
      ? [
          {
            kind: "automation" as const,
            key: versions.automation.document.key,
            contentHash: versions.automation.contentHash,
          },
        ]
      : []),
  ]);

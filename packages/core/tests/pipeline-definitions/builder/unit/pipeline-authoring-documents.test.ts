import { describe, expect } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { concurrentTest } from "tests/utils";
import { builderBundleStepSchema } from "@/pipeline-definitions/builder/contracts/builder-bundle-contracts";
import { pipelineDocumentSchema } from "@scarn/sdk/contracts/pipeline-document";
import { automationDocumentSchema } from "@scarn/sdk/contracts/automation-document";
import type { z } from "zod";

/**
 * Every ```json fence of the pipeline-authoring skill's `documents.md` must
 * parse with the real schema of what it shows; the `##` heading above a
 * fence names which.
 */
const documentsPath = path.resolve(
  import.meta.dir,
  "../../../../../opencode-plugin/skills/pipeline-authoring/reference/documents.md",
);

const SCHEMAS: Record<string, z.ZodType> = {
  "Step definition": builderBundleStepSchema,
  "Pipeline document": pipelineDocumentSchema,
  "Project automation document": automationDocumentSchema,
};

const jsonFences = (markdown: string) => {
  const fences: { heading: string; json: string }[] = [];
  let heading = "";
  const lines = markdown.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (line.startsWith("## ")) heading = line.slice(3).trim();
    if (line.trim() === "```json") {
      const end = lines.indexOf("```", index + 1);
      fences.push({ heading, json: lines.slice(index + 1, end).join("\n") });
      index = end;
    }
  }
  return fences;
};

describe("pipeline-authoring documents.md", () => {
  const fences = jsonFences(readFileSync(documentsPath, "utf8"));

  concurrentTest("shows one example per document kind", () => {
    expect(fences.map((fence) => fence.heading).sort()).toEqual(
      Object.keys(SCHEMAS).sort(),
    );
  });

  for (const fence of fences) {
    concurrentTest(`its ${fence.heading} example parses`, () => {
      const schema = SCHEMAS[fence.heading];
      if (!schema) throw new Error(`No schema for '${fence.heading}'`);
      const result = schema.safeParse(JSON.parse(fence.json));
      expect(result.error?.issues ?? []).toEqual([]);
    });
  }
});

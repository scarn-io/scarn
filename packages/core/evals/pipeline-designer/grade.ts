/**
 * The designer eval's grader: deterministic checks of one draft bundle
 * against its case, with the same validators saving a draft runs
 * (`saveBuilderDrafts`), fed from the fixture catalog instead of a database.
 */
import { canonicalJson } from "@scarn/core/lib/canonical-json";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { saveBuilderDraftsBodySchema } from "@scarn/core/pipeline-definitions/builder/contracts/builder-bundle-contracts";
import { createStepDefinitionInputSchema } from "@scarn/core/pipeline-definitions/step-definition/contracts/step-definition-contracts";
import { scheduledStepGrantErrors } from "@scarn/core/pipeline-definitions/automation/application/no-work-item-target-grants";
import type { Grant } from "@scarn/core/tasks/task/domain/grants";
import {
  automationDocumentSchema,
  type AutomationDocument,
  type AutomationScope,
} from "@scarn/sdk/contracts/automation-document";
import {
  stepHasSideEffects,
  type JsonSchema,
  type StepCatalog,
} from "@scarn/sdk/contracts/pipeline-document";
import { validateAutomation } from "@scarn/shared-core/automations";
import {
  formatValidationError,
  validatePipeline,
} from "@scarn/shared-core/pipelines";
import type { DesignerEvalCase } from "./cases";
import { fixtureCatalog, type FixtureCatalog } from "./fixture-catalog";

export type GradeCheck = { name: string; ok: boolean; detail?: string };

export type DesignerEvalGrade = {
  caseId: string;
  passed: boolean;
  checks: GradeCheck[];
};

const EVAL_PROJECT_ID = parseUuidV7("0196917c-532c-75aa-b7d5-0a84b71a1f10");

type EffectiveStep = {
  inputSchemaJson: AnyJsonObject;
  resultSchemaJson: AnyJsonObject | null;
  errors: string[];
  grants: Grant[];
  repo?: { mode: "readOnly" | "readWrite" } | undefined;
};

/** What decides a step's behaviour, as `draftStep` compares it with the active version. */
const stepContent = (step: {
  name: string;
  description?: string | null;
  prompt?: string | null;
  inputSchemaJson: AnyJsonObject;
  resultSchemaJson: AnyJsonObject | null;
  errors?: string[] | undefined;
  retry?: unknown[] | undefined;
  grants?: Grant[] | undefined;
  maxTurns?: number | null | undefined;
  grantRequests?: boolean | undefined;
  repo?: { mode: string } | undefined;
}): string =>
  canonicalJson({
    name: step.name,
    description: step.description ?? null,
    prompt: step.prompt ?? null,
    inputSchemaJson: step.inputSchemaJson,
    resultSchemaJson: step.resultSchemaJson,
    errors: step.errors ?? [],
    retry: step.retry ?? [],
    grants: step.grants ?? [],
    maxTurns: step.maxTurns ?? null,
    grantRequests: step.grantRequests ?? false,
    repo: step.repo ?? { mode: "readWrite" },
  });

/**
 * `base` against the fixture's active version 1, as `checkBase` does:
 * creating a key the project has with other content is a conflict, editing
 * any version but 1 (or a key it doesn't have) is stale.
 */
const baseProblem = (
  kind: string,
  key: string,
  base: number | null,
  exists: boolean,
  sameAsActive: boolean,
): string | null => {
  if (base === null && exists && !sameAsActive) {
    return `${kind} '${key}' already exists with other content and the draft creates it (base: null)`;
  }
  if (base !== null && (!exists || base !== 1)) {
    return `${kind} '${key}' has base ${String(base)}, but the active version is ${exists ? "1" : "none"}`;
  }
  return null;
};

const pipelineTargetsOf = (document: AutomationDocument): string[] =>
  document.rules.flatMap((rule) =>
    [
      ...rule.next.routes,
      ...(rule.next.otherwise ? [rule.next.otherwise] : []),
    ].flatMap((target) => (target.kind === "pipeline" ? [target.to] : [])),
  );

const stepsOfPipeline = (document: AnyJsonObject): string[] => {
  const nodes = document["nodes"];
  if (typeof nodes !== "object" || nodes === null || Array.isArray(nodes)) {
    return [];
  }
  return Object.values(nodes).flatMap((node) =>
    typeof node === "object" &&
    node !== null &&
    !Array.isArray(node) &&
    node["kind"] === "step" &&
    typeof node["step"] === "string"
      ? [node["step"]]
      : [],
  );
};

const stepCatalogOf = (
  steps: ReadonlyMap<string, EffectiveStep>,
): StepCatalog =>
  Object.fromEntries(
    [...steps].map(([key, step]) => [
      key,
      {
        inputSchema: step.inputSchemaJson,
        resultSchema: step.resultSchemaJson,
        errors: step.errors,
        sideEffects: stepHasSideEffects(step),
      },
    ]),
  );

/**
 * Grades `bundle` (a `POST …/drafts` body, e.g. `draft.bundle` of
 * `GET …/drafts/latest`) against `evalCase`: it validates as saving a draft
 * would, holds no ungated side effect, and meets the case's reuse, trigger
 * and side-effect expectations. `catalog` defaults to the case's own.
 */
export const gradeDraft = (
  evalCase: DesignerEvalCase,
  // eslint-disable-next-line local/no-unknown-parameter-type -- grades whatever the designer saved; parsed below
  bundle: unknown,
  catalog: FixtureCatalog = fixtureCatalog(evalCase.catalog),
): DesignerEvalGrade => {
  const checks: GradeCheck[] = [];
  const check = (name: string, problems: string[]) => {
    checks.push(
      problems.length === 0
        ? { name, ok: true }
        : { name, ok: false, detail: problems.join("\n") },
    );
  };
  const done = (): DesignerEvalGrade => ({
    caseId: evalCase.id,
    passed: checks.every((entry) => entry.ok),
    checks,
  });

  const parsed = saveBuilderDraftsBodySchema.safeParse(bundle);
  if (!parsed.success) {
    check("bundle shape", [parsed.error.message]);
    return done();
  }
  const { steps, pipeline, automation } = parsed.data;
  check("bundle shape", []);

  const effective = new Map<string, EffectiveStep>(catalog.steps);
  const stepProblems: string[] = [];
  for (const { base, ...step } of steps) {
    const input = createStepDefinitionInputSchema.safeParse({
      ...step,
      projectId: EVAL_PROJECT_ID,
      status: "draft",
    });
    if (!input.success) {
      stepProblems.push(`step '${step.key}': ${input.error.message}`);
      continue;
    }
    const active = catalog.steps.get(step.key);
    const problem = baseProblem(
      "step",
      step.key,
      base,
      active !== undefined,
      active !== undefined && stepContent(active) === stepContent(step),
    );
    if (problem) stepProblems.push(problem);
    effective.set(step.key, step);
  }
  check("steps validate", stepProblems);
  const stepCatalog = stepCatalogOf(effective);

  const pipelineKey =
    pipeline && typeof pipeline.document["key"] === "string"
      ? pipeline.document["key"]
      : null;
  const pipelineProblems: string[] = [];
  const pipelineWarnings: string[] = [];
  let pipelineInput: JsonSchema | undefined;
  if (pipeline) {
    const result = validatePipeline(pipeline.document, stepCatalog);
    pipelineProblems.push(...result.errors.map(formatValidationError));
    pipelineWarnings.push(
      ...result.warnings
        .filter((warning) => warning.code === "PIPELINE_UNGATED_SIDE_EFFECT")
        .map(formatValidationError),
    );
    pipelineInput = result.ok ? result.document.inputSchema : undefined;
    const active = pipelineKey ? catalog.pipelines.get(pipelineKey) : undefined;
    const problem = pipelineKey
      ? baseProblem(
          "pipeline",
          pipelineKey,
          pipeline.base,
          active !== undefined,
          active !== undefined &&
            canonicalJson(active) === canonicalJson(pipeline.document),
        )
      : null;
    if (problem) pipelineProblems.push(problem);
  }
  check("pipeline validates", pipelineProblems);
  check("no PIPELINE_UNGATED_SIDE_EFFECT", pipelineWarnings);

  const automationProblems: string[] = [];
  const parsedAutomation = automation
    ? automationDocumentSchema.safeParse(automation.document)
    : null;
  if (automation) {
    const pipelines = new Map<string, JsonSchema | undefined>(
      [...catalog.pipelines].map(([key, document]) => [
        key,
        document["inputSchema"] as JsonSchema | undefined,
      ]),
    );
    if (pipelineKey) pipelines.set(pipelineKey, pipelineInput);
    const automations = new Map<string, AutomationScope>(
      [...catalog.automations].map(([key, document]) => [key, document.scope]),
    );
    const document = parsedAutomation?.data;
    if (document) automations.set(document.key, document.scope);
    const result = validateAutomation(automation.document, {
      steps: stepCatalog,
      pipelines,
      automations,
    });
    automationProblems.push(...result.errors.map(formatValidationError));
    if (document) {
      if (document.scope !== "project") {
        automationProblems.push(
          `automation '${document.key}' is a work-item automation; the builder saves only project automations`,
        );
      }
      automationProblems.push(
        ...scheduledStepGrantErrors(
          document,
          new Map([...effective].map(([key, step]) => [key, step.grants])),
        ).map(formatValidationError),
      );
      const active = catalog.automations.get(document.key);
      const problem = baseProblem(
        "automation",
        document.key,
        automation.base,
        active !== undefined,
        active !== undefined &&
          canonicalJson(active) === canonicalJson(automation.document),
      );
      if (problem) automationProblems.push(problem);
    }
  }
  check("automation validates", automationProblems);

  const automationDocument = parsedAutomation?.data ?? null;
  const reused = evalCase.expect.reusesPipeline;
  if (reused) {
    const problems: string[] = [];
    if (
      pipeline &&
      pipelineKey === reused &&
      canonicalJson(pipeline.document) !==
        canonicalJson(catalog.pipelines.get(reused) ?? {})
    ) {
      problems.push(`the draft changes '${reused}' instead of reusing it`);
    }
    if (!automationDocument?.rules.length) {
      problems.push(`no automation starts '${reused}'`);
    } else if (!pipelineTargetsOf(automationDocument).includes(reused)) {
      problems.push(
        `the automation starts ${JSON.stringify(pipelineTargetsOf(automationDocument))}, not '${reused}'`,
      );
    }
    check(`reuses '${reused}'`, problems);
  } else {
    check(
      "drafts a pipeline",
      pipeline ? [] : ["the draft has no pipeline and reuses none"],
    );
  }

  const trigger = evalCase.expect.trigger;
  if (trigger === "manual") {
    check(
      "started by hand",
      automationDocument
        ? [`the draft adds automation '${automationDocument.key}'`]
        : [],
    );
  } else if (trigger) {
    const events = automationDocument?.rules.map((rule) => rule.event) ?? [];
    const expected =
      trigger === "slack.mention" ? "integrations.slack.mention" : trigger;
    check(
      `starts on ${trigger}`,
      events.some((event) => event === expected)
        ? []
        : [`the automation's events are ${JSON.stringify(events)}`],
    );
  }

  if (evalCase.expect.sideEffects) {
    const used = pipeline ? stepsOfPipeline(pipeline.document) : [];
    check(
      "does the side effect",
      used.some((key) => stepCatalog[key]?.sideEffects)
        ? []
        : ["no step the pipeline runs has side effects"],
    );
  }

  return done();
};

/**
 * The project catalog a designer chat reads in its first-turn context
 * (decision 3 of `docs/plans/ai-pipeline-designer.md`): the project's active
 * step definitions, active pipelines and automations, one line each, so the
 * agent reuses what exists instead of duplicating it. Only a fresh session's
 * prompt carries it; a restored session already has it.
 */

import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import type { StepDefinitionEntity } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";
import type { StepDefinitionKind } from "@scarn/core/pipeline-definitions/step-definition/contracts/step-definition-terms";
import type { PipelineGraphRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-repo";
import type { AutomationRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-repo";
import type { TaskExecutionConfigRepo } from "@scarn/core/tasks/task-execution-config/application/task-execution-config-repo";
import { stepHasSideEffects } from "@scarn/shared-core/pipelines";
import type {
  AutomationDocument,
  AutomationScope,
} from "@scarn/shared-core/automations";

/** A JSON Schema's top-level property names, and which of them are required. */
export type SchemaSummary = { properties: string[]; required: string[] };

export type CatalogStep = {
  key: string;
  name: string;
  description: string | null;
  kind: StepDefinitionKind;
  input: SchemaSummary;
  /** Null: a conversation step. */
  result: SchemaSummary | null;
  sideEffects: boolean;
};

export type CatalogPipeline = {
  key: string;
  title: string;
  input: SchemaSummary;
};

export type CatalogAutomation = {
  key: string;
  title: string | null;
  scope: AutomationScope;
  enabled: boolean;
  /** What its rules start, as `pipeline <key>` or `step <key>`. */
  starts: string[];
};

export type DesignerCatalog = {
  steps: CatalogStep[];
  pipelines: CatalogPipeline[];
  automations: CatalogAutomation[];
};

export const DESIGNER_CATALOG_LIST_CAP = 50;
const DESCRIPTION_MAX_LENGTH = 120;

/** A stored JSON Schema: an object schema, a boolean schema, or none. */
type SchemaLike =
  Readonly<Record<string, unknown>> | boolean | null | undefined;

export const summarizeSchema = (schema: SchemaLike): SchemaSummary => {
  if (typeof schema !== "object" || schema === null) {
    return { properties: [], required: [] };
  }
  const declared = schema["properties"];
  const properties =
    typeof declared === "object" &&
    declared !== null &&
    !Array.isArray(declared)
      ? Object.keys(declared).sort()
      : [];
  const required = Array.isArray(schema["required"])
    ? schema["required"].filter(
        (name): name is string => typeof name === "string",
      )
    : [];
  return { properties, required };
};

const byKey = <T extends { key: string }>(a: T, b: T) =>
  a.key < b.key ? -1 : a.key > b.key ? 1 : 0;

const latestActivePerKey = (
  steps: readonly StepDefinitionEntity[],
): StepDefinitionEntity[] => {
  const latest = new Map<string, StepDefinitionEntity>();
  for (const step of steps) {
    if (step.status !== "active") continue;
    const current = latest.get(step.key);
    if (!current || step.version > current.version) {
      latest.set(step.key, step);
    }
  }
  return [...latest.values()];
};

const automationStarts = (document: AutomationDocument | null): string[] => {
  const starts = new Set<string>();
  for (const rule of document?.rules ?? []) {
    const targets = [...rule.next.routes, rule.next.otherwise];
    for (const target of targets) {
      if (target?.kind === "pipeline" || target?.kind === "step") {
        starts.add(`${target.kind} ${target.to}`);
      }
    }
  }
  return [...starts].sort();
};

export type DesignerCatalogDeps = {
  stepDefinitionRepo: Pick<StepDefinitionRepo, "listByProjectId">;
  taskExecutionConfigRepo: Pick<TaskExecutionConfigRepo, "loadMany">;
  pipelineGraphRepo: Pick<PipelineGraphRepo, "listByProjectId">;
  automationRepo: Pick<AutomationRepo, "listByProjectId">;
};

/** Reads the project's catalog straight from its repos: the run's claim, not a user, authorizes it. */
export const loadDesignerCatalog = async (
  projectId: UuidV7,
  deps: DesignerCatalogDeps,
): Promise<DesignerCatalog> => {
  const [allSteps, pipelines, automations] = await Promise.all([
    deps.stepDefinitionRepo.listByProjectId(projectId),
    deps.pipelineGraphRepo.listByProjectId(projectId, {
      includeArchived: false,
    }),
    deps.automationRepo.listByProjectId(projectId),
  ]);
  const steps = latestActivePerKey(allSteps);
  const configs = await deps.taskExecutionConfigRepo.loadMany(
    steps.flatMap((step) =>
      step.taskExecutionConfigId === null ? [] : [step.taskExecutionConfigId],
    ),
  );
  const gitById = new Map(configs.map((config) => [config.id, config.git]));
  return {
    steps: steps.map((step) => ({
      key: step.key,
      name: step.name,
      description: step.description,
      kind: step.kind,
      input: summarizeSchema(step.inputSchemaJson),
      result:
        step.resultSchemaJson === null
          ? null
          : summarizeSchema(step.resultSchemaJson),
      sideEffects: stepHasSideEffects({
        grants: step.grants,
        repo:
          step.taskExecutionConfigId === null
            ? null
            : gitById.get(step.taskExecutionConfigId),
      }),
    })),
    pipelines: pipelines.flatMap(({ handle, currentVersion }) =>
      currentVersion === null
        ? []
        : [
            {
              key: handle.key,
              title: currentVersion.definitionJson.title ?? handle.name,
              input: summarizeSchema(currentVersion.definitionJson.inputSchema),
            },
          ],
    ),
    automations: automations.map(({ automation, latestVersion }) => ({
      key: automation.key,
      title: automation.title,
      scope: automation.scope,
      enabled: automation.enabled,
      starts: automationStarts(latestVersion?.document ?? null),
    })),
  };
};

const KIND_LABELS: Record<StepDefinitionKind, string> = {
  user_defined: "agent",
  code: "code",
  mcp_tool: "mcp_tool",
  built_in: "built_in",
};

const shortText = (text: string): string => {
  const firstLine = (text.split("\n")[0] ?? "").trim().replace(/\.+$/, "");
  return firstLine.length > DESCRIPTION_MAX_LENGTH
    ? `${firstLine.slice(0, DESCRIPTION_MAX_LENGTH - 1)}…`
    : firstLine;
};

const formatSchema = (summary: SchemaSummary): string =>
  summary.properties.length === 0
    ? "none"
    : summary.properties
        .map((name) => (summary.required.includes(name) ? `${name}*` : name))
        .join(", ");

const stepLine = (step: CatalogStep): string => {
  const about = step.description
    ? `${step.name}: ${shortText(step.description)}`
    : step.name;
  const result =
    step.result === null ? "conversation" : formatSchema(step.result);
  const effects = step.sideEffects ? "side effects" : "no side effects";
  return `- \`${step.key}\` (${KIND_LABELS[step.kind]}, ${effects}): ${about}. Input: ${formatSchema(step.input)}. Result: ${result}.`;
};

const pipelineLine = (pipeline: CatalogPipeline): string =>
  `- \`${pipeline.key}\`: ${pipeline.title}. Input: ${formatSchema(pipeline.input)}.`;

const automationLine = (automation: CatalogAutomation): string => {
  const state =
    automation.scope === "project"
      ? `project, ${automation.enabled ? "enabled" : "disabled"}`
      : "work item";
  const title = automation.title ? `: ${shortText(automation.title)}` : "";
  const starts =
    automation.starts.length === 0
      ? ""
      : ` Starts: ${automation.starts.join(", ")}.`;
  return `- \`${automation.key}\` (${state})${title}.${starts}`;
};

const section = <T extends { key: string }>(
  heading: string,
  items: readonly T[],
  line: (item: T) => string,
  cap: number,
): string[] => {
  if (items.length === 0) return [`${heading}: none.`];
  const shown = [...items].sort(byKey).slice(0, cap).map(line);
  const more =
    items.length > cap ? [`- and ${String(items.length - cap)} more`] : [];
  return [`${heading}:`, ...shown, ...more];
};

/**
 * The catalog as prompt lines: a heading, then step definitions, pipelines
 * and automations, each sorted by key and capped at `cap` lines. Required
 * input properties end in `*`.
 */
export const buildDesignerCatalogLines = (
  catalog: DesignerCatalog,
  cap: number = DESIGNER_CATALOG_LIST_CAP,
): string[] => [
  "Project catalog: what this project already has. Prefer reusing a step or pipeline here over adding a new one. Required input properties end in `*`.",
  ...section("Step definitions", catalog.steps, stepLine, cap),
  ...section("Active pipelines", catalog.pipelines, pipelineLine, cap),
  ...section("Automations", catalog.automations, automationLine, cap),
];

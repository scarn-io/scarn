/**
 * A **Starter**: a ready-made builder bundle a member picks to begin a
 * pipeline in the builder. It holds agent step definitions (`user_defined`
 * only), a pipeline document, optionally a project automation document, and
 * the copy the builder shows. Starters are code, versioned with the app.
 *
 * `steps`, `pipeline` and `automation` are shaped so a builder bundle save
 * can take them as they are.
 */
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import type { RepoConfigInput } from "@scarn/core/common/contracts/repo-config";
import type { Grant } from "@scarn/core/tasks/task/domain/grants";
import type { AutomationDocument } from "@scarn/sdk/contracts/automation-document";
import {
  stepHasSideEffects,
  type PipelineDocument,
  type StepCatalog,
} from "@scarn/sdk/contracts/pipeline-document";

/** An agent step definition a starter brings, without the project or version it is saved under. */
export type StarterStepDefinition = {
  key: string;
  name: string;
  description: string;
  prompt: string;
  kind: "user_defined";
  inputSchemaJson: AnyJsonObject;
  /** Null: a conversation step. */
  resultSchemaJson: AnyJsonObject | null;
  errors: string[];
  grants: Grant[];
  /** Omitted: the runtime default, `readWrite`. */
  repo?: RepoConfigInput;
};

export type Starter = {
  key: string;
  name: string;
  pitch: string;
  /** What starts it, in words, e.g. "New issue labelled bug". */
  trigger: string;
  steps: StarterStepDefinition[];
  pipeline: PipelineDocument;
  automation: AutomationDocument | null;
};

/** The step contracts the validators need, from the starter's own steps. */
export const starterStepCatalog = (starter: Starter): StepCatalog =>
  Object.fromEntries(
    starter.steps.map((step) => [
      step.key,
      {
        inputSchema: step.inputSchemaJson,
        resultSchema: step.resultSchemaJson,
        errors: step.errors,
        sideEffects: stepHasSideEffects(step),
      },
    ]),
  );

/** A project automation that starts `pipeline` on every new work item labelled `label`. */
export const startOnLabel = (
  key: string,
  label: string,
  pipeline: string,
): AutomationDocument => ({
  kind: "automation",
  schemaVersion: 1,
  key,
  title: `Start on ${label}`,
  scope: "project",
  rules: [
    {
      key: `new-${label}`,
      event: "workItem.created",
      next: {
        routes: [
          {
            when: {
              path: "event.workItem.labels",
              op: "contains",
              value: label,
            },
            kind: "pipeline",
            to: pipeline,
            on: "workItem",
          },
        ],
      },
    },
  ],
});

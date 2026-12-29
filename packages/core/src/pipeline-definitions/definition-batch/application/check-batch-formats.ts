import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import {
  environmentContentSchema,
  environmentNameSchema,
} from "@scarn/core/pipeline-definitions/environment/contracts/environment-format";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import { findProjectConnectorProblems } from "@scarn/core/connections/project-connector/application/put-project-connectors";
import {
  concurrencyGroupDefinitionSchema,
  concurrencyGroupKeySchema,
} from "@scarn/core/pipeline-definitions/concurrency-group/contracts/concurrency-group-contracts";
import { ConcurrencyGroupEntity } from "@scarn/core/pipeline-definitions/concurrency-group/domain/concurrency-group-entity";
import type { EnvironmentWithLatestVersion } from "@scarn/core/pipeline-definitions/environment/application/environment-repo";
import { EnvironmentEntity } from "@scarn/core/pipeline-definitions/environment/domain/environment-entity";
import { EnvironmentVersionEntity } from "@scarn/core/pipeline-definitions/environment/domain/environment-version-entity";
import { upsertStepDefinitionInputSchema } from "@scarn/core/pipeline-definitions/step-definition/contracts/step-definition-contracts";
import type { ParsedUpsertStepDefinitionInput } from "@scarn/core/pipeline-definitions/step-definition/application/prepare-step-definition-version";
import type {
  DefinitionIssue,
  ParsedDefinitionBatch,
} from "../contracts/definition-batch-contracts";
import { zodIssues, type IssueTarget } from "./definition-issues";

type Batch = ParsedDefinitionBatch;

/** The items whose formats are valid, parsed, and every format issue. */
export type CheckedFormats = {
  issues: DefinitionIssue[];
  environments: Map<string, EnvironmentWithLatestVersion>;
  concurrencyGroups: Map<string, ConcurrencyGroupEntity>;
  steps: { target: IssueTarget; parsed: ParsedUpsertStepDefinitionInput }[];
};

const stepKeyOf = (step: AnyJsonObject, index: number): string =>
  typeof step["key"] === "string" ? step["key"] : `#${String(index)}`;

const checkEnvironments = (
  projectId: UuidV7,
  environments: Batch["environments"],
  context: { actorId: UuidV7; now: Date },
  checked: CheckedFormats,
) => {
  for (const { name, content } of environments) {
    const target = { kind: "environment", key: name } as const;
    const parsedName = environmentNameSchema.safeParse(name);
    if (!parsedName.success) {
      checked.issues.push(
        ...zodIssues(
          { ...target, at: ["name"] },
          parsedName.error,
          "ENVIRONMENT_NAME_INVALID",
        ),
      );
    }
    const parsedContent = environmentContentSchema.safeParse(content);
    if (!parsedContent.success) {
      checked.issues.push(
        ...zodIssues(
          { ...target, at: ["content"] },
          parsedContent.error,
          "ENVIRONMENT_CONTENT_INVALID",
        ),
      );
    }
    if (!parsedName.success || !parsedContent.success) continue;
    const environment = EnvironmentEntity.create({
      projectId,
      name,
      now: context.now,
    });
    checked.environments.set(name, {
      environment,
      latestVersion: EnvironmentVersionEntity.create({
        environmentId: environment.id,
        version: 1,
        content: parsedContent.data,
        createdByUserId: context.actorId,
        createdAt: context.now,
      }),
    });
  }
};

const checkConcurrencyGroups = (
  projectId: UuidV7,
  groups: Batch["concurrencyGroups"],
  now: Date,
  checked: CheckedFormats,
) => {
  for (const { key, content } of groups) {
    const target = { kind: "concurrencyGroup", key } as const;
    const parsedKey = concurrencyGroupKeySchema.safeParse(key);
    if (!parsedKey.success) {
      checked.issues.push(
        ...zodIssues(
          { ...target, at: ["key"] },
          parsedKey.error,
          "CONCURRENCY_GROUP_INVALID",
        ),
      );
    }
    const parsed = concurrencyGroupDefinitionSchema.safeParse(content);
    if (!parsed.success) {
      checked.issues.push(
        ...zodIssues(
          { ...target, at: ["content"] },
          parsed.error,
          "CONCURRENCY_GROUP_INVALID",
        ),
      );
    }
    if (!parsedKey.success || !parsed.success) continue;
    checked.concurrencyGroups.set(
      key,
      ConcurrencyGroupEntity.create({
        projectId,
        kind: "named",
        name: key,
        per: parsed.data.per,
        limit: { max: parsed.data.max, waiting: parsed.data.waiting },
        description: parsed.data.description ?? null,
        now,
      }),
    );
  }
};

const checkConnectors = (
  connectors: Batch["connectors"],
  checked: CheckedFormats,
) => {
  for (const problem of findProjectConnectorProblems(connectors).problems) {
    checked.issues.push(
      ...problem.problems.map((message) => ({
        kind: "connector" as const,
        key: problem.connectorId ?? `#${String(problem.index)}`,
        path: "",
        code: problem.code,
        message,
      })),
    );
  }
};

const checkSteps = (
  projectId: UuidV7,
  steps: Batch["steps"],
  checked: CheckedFormats,
) => {
  for (const [index, step] of steps.entries()) {
    const target = { kind: "step", key: stepKeyOf(step, index) } as const;
    const parsed = upsertStepDefinitionInputSchema.safeParse({
      ...step,
      projectId,
    });
    if (!parsed.success) {
      checked.issues.push(...zodIssues(target, parsed.error, "STEP_INVALID"));
      continue;
    }
    checked.steps.push({ target, parsed: parsed.data });
  }
};

/**
 * Checks each environment, concurrency group, connector and step of the
 * batch against its format, as its publish route does. Pipelines and
 * automations are checked with their cross-references, by the same calls
 * their publish routes make.
 */
export const checkBatchFormats = (
  projectId: UuidV7,
  batch: Batch,
  context: { actorId: UuidV7; now: Date },
): CheckedFormats => {
  const checked: CheckedFormats = {
    issues: [],
    environments: new Map(),
    concurrencyGroups: new Map(),
    steps: [],
  };
  checkEnvironments(projectId, batch.environments, context, checked);
  checkConcurrencyGroups(
    projectId,
    batch.concurrencyGroups,
    context.now,
    checked,
  );
  checkConnectors(batch.connectors, checked);
  checkSteps(projectId, batch.steps, checked);
  return checked;
};

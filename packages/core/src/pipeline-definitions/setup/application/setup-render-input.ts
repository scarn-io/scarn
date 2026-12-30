import type { StepSpecUpsertBody } from "@scarn/sdk/steps";
import { resolveRepoConfig } from "@scarn/shared-core/steps";
import { DEFAULT_LOG_ARCHIVE } from "@scarn/core/tasks/task/contracts/log-archive";
import type { StepDefinitionContract } from "@scarn/core/pipeline-definitions/step-definition/contracts/step-definition-contracts";

/**
 * The stored repo config without the fields its mode fills in by default,
 * as an author would write it: `{ mode }` plus what they set.
 */
const authoredRepo = (
  repo: StepDefinitionContract["repo"],
): StepSpecUpsertBody["repo"] => {
  if (repo.mode === "commit") {
    const { mode, sha, gitCredentials } = repo;
    return {
      mode,
      sha,
      ...(gitCredentials === "auto" ? {} : { gitCredentials }),
    };
  }
  const defaults: Record<string, unknown> = resolveRepoConfig({
    mode: repo.mode,
  });
  return Object.fromEntries(
    Object.entries(repo).filter(
      ([field, value]) =>
        field === "mode" ||
        JSON.stringify(value) !== JSON.stringify(defaults[field]),
    ),
  ) as StepSpecUpsertBody["repo"];
};

/**
 * A stored step version as the upsert body that would store it again: the
 * inverse of `upsertStepDefinition`'s entity creation, for rendering a
 * setup's steps as code. Defaults the server filled in (the repo config's
 * fields, `logs: always`) are left out again, as an author would; upserting
 * the body again stores the same content. Version provenance (origin,
 * author, git commit) isn't part of the body.
 */
export const stepDefinitionToUpsertBody = (
  step: StepDefinitionContract,
): StepSpecUpsertBody => ({
  key: step.key,
  name: step.name,
  description: step.description,
  prompt: step.prompt,
  kind: step.kind,
  entrypointJson: step.entrypointJson,
  ...(step.toolCallJson === null ? {} : { toolCallJson: step.toolCallJson }),
  environment: step.environment,
  repo: authoredRepo(step.repo),
  inputSchemaJson: step.inputSchemaJson,
  resultSchemaJson: step.resultSchemaJson,
  opencodeMcpJson: step.opencodeMcpJson,
  healthChecksJson: step.healthChecksJson,
  errors: [...step.errors],
  retry: step.retry.map((entry) => ({
    on: [...entry.on],
    maxAttempts: entry.maxAttempts,
  })),
  maxTurns: step.maxTurns,
  concurrency: step.concurrency,
  concurrencyGroups: [...step.concurrencyGroups],
  ...(step.logs.archive === DEFAULT_LOG_ARCHIVE
    ? {}
    : { logs: { archive: step.logs.archive } }),
  grants: step.grants.flatMap((grant) =>
    grant.resource === "repo" ? [] : [{ ...grant }],
  ),
  grantRequests: step.grantRequests,
  ...(step.saveOutputs.length === 0
    ? {}
    : { saveOutputs: step.saveOutputs.map((rule) => ({ ...rule })) }),
  status: step.status,
});

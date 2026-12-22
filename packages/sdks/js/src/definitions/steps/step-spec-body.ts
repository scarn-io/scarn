/**
 * `stepSpecToUpsertBody`: a step spec as the body upserting it takes, minus
 * the project. Push sends it; the server turns library builds into builder
 * bundles with it.
 */
import type { PutApiStepDefinitionsData } from "../../generated/types.gen";
import type { StepDefinitionSpec } from "./define-step";

export type UpsertStepDefinitionInput = PutApiStepDefinitionsData["body"];
export type StepSpecUpsertBody = Omit<UpsertStepDefinitionInput, "projectId">;

/**
 * What a step without an `input` schema accepts, and what a code
 * step without a `resultSchema` returns. An agent step without a `result` is
 * sent with a null result schema: a conversation step.
 */
const ANY_OBJECT_SCHEMA = { type: "object" };

/**
 * Built field by field so the spec's transient `entrypoint.fn` (a live,
 * unserializable function reference — present only if a caller bypasses
 * `collect-definitions.ts`'s own strip step) is never included.
 */
export function stepSpecToUpsertBody(
  spec: StepDefinitionSpec,
): StepSpecUpsertBody {
  return {
    key: spec.key,
    name: spec.name,
    description: spec.description,
    prompt: spec.prompt ?? null,
    kind: spec.kind,
    entrypointJson: spec.entrypointJson ?? null,
    environment: spec.environment,
    repo: spec.repo,
    inputSchemaJson: spec.inputSchemaJson ?? ANY_OBJECT_SCHEMA,
    resultSchemaJson:
      spec.kind === "code"
        ? (spec.resultSchemaJson ?? ANY_OBJECT_SCHEMA)
        : spec.resultSchemaJson,
    opencodeMcpJson: spec.opencodeMcpJson,
    healthChecksJson: spec.healthChecksJson,
    errors: [...(spec.errors ?? [])],
    retry: (spec.retryJson ?? []).map((entry) => ({
      on: [...entry.on],
      maxAttempts: entry.maxAttempts,
    })),
    maxTurns: spec.maxTurns ?? null,
    concurrency: spec.concurrency ?? null,
    concurrencyGroups: [...(spec.concurrencyGroups ?? [])],
    ...(spec.logs !== undefined
      ? { logs: { archive: spec.logs.archive } }
      : {}),
    grants: (spec.grants ?? []).map((grant) => ({ ...grant })),
    grantRequests: spec.grantRequests === true,
    ...(spec.saveOutputs !== undefined && spec.saveOutputs.length > 0
      ? { saveOutputs: spec.saveOutputs.map((rule) => ({ ...rule })) }
      : {}),
    status: spec.status,
    ...(spec.toolCall !== undefined
      ? { toolCallJson: structuredClone(spec.toolCall) }
      : {}),
  };
}

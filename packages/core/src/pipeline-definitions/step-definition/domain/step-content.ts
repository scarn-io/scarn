import { canonicalJson } from "@scarn/core/lib/canonical-json";
import type { StepDefinitionEntity } from "./step-definition-entity";

/**
 * What decides a step version's behaviour, as canonical JSON, so equal
 * content compares equal: everything but the row's identity, number,
 * status and builder bookkeeping. A push and a builder draft save both use
 * it to store the same content once.
 */
export const stepContent = (step: StepDefinitionEntity): string => {
  const {
    id,
    createdAt,
    updatedAt,
    version,
    status,
    builderSessionId,
    savedByTaskRunId,
    baseVersion,
    origin,
    createdByUserId,
    gitCommit,
    gitBranch,
    setupId,
    ...content
  } = step.toJSON();
  void [id, createdAt, updatedAt, version, status, setupId];
  void [builderSessionId, savedByTaskRunId, baseVersion];
  void [origin, createdByUserId, gitCommit, gitBranch];
  return canonicalJson(content);
};

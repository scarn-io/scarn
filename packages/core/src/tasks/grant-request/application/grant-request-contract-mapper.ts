import type { GrantRequestContract } from "../contracts/grant-request-contracts";
import type { GrantRequest } from "../domain/grant-request";

export const grantRequestToContract = (
  request: GrantRequest,
): GrantRequestContract => ({
  id: request.id,
  taskId: request.taskId,
  taskRunId: request.taskRunId,
  reason: request.reason,
  requested: request.requested,
  status: request.status,
  approved: request.approved,
  note: request.note,
  decidedByUserId: request.decidedByUserId,
  decidedAt: request.decidedAt?.toISOString() ?? null,
  createdAt: request.createdAt.toISOString(),
});

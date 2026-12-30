/**
 * A person decides a Task's pending grant request: approves all, some or
 * none of the requested grants. The approved ones join the Task's grants, a
 * `system` message linked to the request says what was decided, and the
 * Task resumes with a `continuation` run, as a reply does. A chat can't
 * pause, so its request ends its turn: approving it starts the follow-up
 * holding the approved grants instead, and denying it starts nothing.
 */
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  CoreError,
  CoreValidationError,
  InvariantViolationError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import { postConversationSystemMessage } from "@scarn/core/conversations/conversation/application/conversation-messages";
import {
  decideGrantRequestInputSchema,
  type DecideGrantRequestInput,
} from "@scarn/core/tasks/grant-request/contracts/grant-request-contracts";
import {
  approvalRefusals,
  approvedCount,
  decideGrantRequest as decide,
  type GrantRequest,
} from "@scarn/core/tasks/grant-request/domain/grant-request";
import {
  deliverGrantDecision,
  lockConversationForMessage,
  type LockedConversation,
  type SendMessageDeps,
} from "@scarn/core/conversations/conversation/application/send-message";
import {
  CodeWriteRequiredError,
  membershipMayWriteCode,
} from "@scarn/core/projects/project/application/code-write";
import { holdsRepoWrite } from "../domain/grants";
import { type Grant } from "../contracts/grants";
import {
  actorName,
  resume,
  type ActedOnTask,
  type ActOnTaskDeps,
} from "./resume-task";

const notPending = (request: GrantRequest) =>
  new CoreError({
    code: "GRANT_REQUEST_NOT_PENDING",
    message: `Grant request ${request.id} isn't pending`,
    status: 409,
  });

/** "alex approved 2 of 3 requested grants", or "alex denied the request". */
const decisionMessage = (name: string, decided: GrantRequest): string => {
  const approved = approvedCount(decided);
  const requested = decided.requested.length;
  if (approved === 0) {
    return `${name} denied the request`;
  }
  if (approved === requested) {
    return requested === 1
      ? `${name} approved the requested grant`
      : `${name} approved all ${String(requested)} requested grants`;
  }
  return `${name} approved ${String(approved)} of ${String(requested)} requested grants`;
};

/**
 * Locks the request's conversation, then its Task (the order a yield takes
 * them), and checks both still wait on this request: 409
 * `GRANT_REQUEST_NOT_PENDING` otherwise.
 */
const lockPending = async (
  request: GrantRequest,
  deps: ActOnTaskDeps,
  tx: DbExecutor,
) => {
  const unlocked = await deps.taskRepo.load(request.taskId, tx);
  if (unlocked?.conversationId == null) {
    throw new InvariantViolationError(
      `Grant request ${request.id} has no Task conversation`,
      "GRANT_REQUEST_CONVERSATION_MISSING",
    );
  }
  const conversation = await deps.conversationRepo.lock(
    unlocked.conversationId,
    tx,
  );
  const task = await deps.taskRepo.lock(request.taskId, tx);
  if (!conversation || !task) {
    throw new InvariantViolationError(
      `Grant request ${request.id} lost its Task or conversation`,
      "GRANT_REQUEST_CONVERSATION_MISSING",
    );
  }
  const pending = await deps.grantRequestRepo.findPendingByTaskId(task.id, tx);
  if (pending?.id !== request.id || task.status !== "waiting_for_person") {
    throw notPending(request);
  }
  return { conversation, task, pending };
};

/**
 * `executions:write`, plus `code:write` when the approval includes the repo
 * grant (403 `CODE_WRITE_REQUIRED`) and `work-items:write` when an approved
 * grant changes work items.
 */
const requirePermissions = async (
  request: GrantRequest,
  approved: readonly Grant[],
  deps: ActOnTaskDeps,
  tx: DbExecutor,
) => {
  const executionsWrite = await deps.userAuthz.requireProjectPermission({
    projectId: request.projectId,
    permission: "executions:write",
    dbExecutor: tx,
  });
  if (
    holdsRepoWrite(approved) &&
    !membershipMayWriteCode(executionsWrite.membership)
  ) {
    throw new CodeWriteRequiredError(
      "Approving write on repo needs the code:write permission on this project",
    );
  }
  if (
    approved.some(
      (grant) => grant.resource !== "repo" && grant.action !== "read",
    )
  ) {
    await deps.userAuthz.requireProjectPermission({
      projectId: request.projectId,
      permission: "work-items:write",
      dbExecutor: tx,
    });
  }
};

type Decision = { approved: readonly Grant[]; note: string | null };

/**
 * `pending` decided by the acting person, after checking each approved
 * grant is covered by a requested one (422 `GRANT_REQUEST_APPROVAL_INVALID`).
 */
const decideChecked = (
  pending: GrantRequest,
  decision: Decision,
  deps: ActOnTaskDeps,
  now: Date,
): GrantRequest => {
  const refusals = approvalRefusals(pending, decision.approved);
  if (refusals.length > 0) {
    throw new CoreValidationError(
      `The approval isn't part of the request: ${refusals.join("; ")}`,
      "GRANT_REQUEST_APPROVAL_INVALID",
      { refusals },
    );
  }
  return decide(pending, { ...decision, userId: deps.userAuthz.actorId, now });
};

/**
 * The conversation, locked as a message would lock it, when `request` is the
 * one an ended chat's turn closed with (decision 11 of
 * `docs/plans/github-app-repo-access.md`): its Task is a chat that ended
 * `succeeded` and is still the conversation's latest. Null for any other
 * request, which `lockPending` handles.
 */
const lockEndedChat = async (
  request: GrantRequest,
  deps: DecideGrantRequestDeps,
  tx: DbExecutor,
): Promise<LockedConversation | null> => {
  const task = await deps.taskRepo.load(request.taskId, tx);
  if (
    task?.chatConfig == null ||
    task.conversationId === null ||
    task.status !== "succeeded"
  ) {
    return null;
  }
  const locked = await lockConversationForMessage(
    task.conversationId,
    deps,
    tx,
  );
  const pending = await deps.grantRequestRepo.findPendingByTaskId(task.id, tx);
  if (locked?.latest.id !== task.id || pending?.id !== request.id) {
    throw notPending(request);
  }
  return locked;
};

/**
 * Decides the request an ended chat's turn closed with. Approving delivers
 * the decision's `system` message as if the approver had replied, starting
 * the follow-up with the approved grants added (`deliverGrantDecision`).
 * Denying posts the decision and starts nothing.
 */
const decideEndedChat = async (
  locked: LockedConversation,
  request: GrantRequest,
  decision: Decision,
  deps: DecideGrantRequestDeps,
  tx: DbExecutor,
): Promise<ActedOnTask> => {
  const now = deps.timeProvider.now();
  const decided = await deps.grantRequestRepo.save(
    decideChecked(request, decision, deps, now),
    tx,
  );
  const message = {
    body: decisionMessage(await actorName(deps, tx), decided),
    grantRequestId: decided.id,
  };
  if (decision.approved.length === 0) {
    await postConversationSystemMessage(
      locked.conversation,
      message,
      (current) => current,
      { ...deps, actorId: deps.userAuthz.actorId },
      tx,
    );
    return { conversationId: locked.conversation.id };
  }
  return await deliverGrantDecision(
    locked,
    { ...message, approved: decision.approved },
    deps,
    tx,
  );
};

export type DecideGrantRequestDeps = ActOnTaskDeps &
  Pick<SendMessageDeps, "taskRunRepo" | "taskGroup">;

/**
 * Decides the pending grant request `grantRequestId` with `approved` (`[]`
 * denies) and an optional `note`. Each approved grant must be covered by a
 * requested one (422 `GRANT_REQUEST_APPROVAL_INVALID`). Needs
 * `executions:write`, `code:write` when the approval includes the repo
 * grant, and `work-items:write` when an approved work item grant isn't
 * `read`. A waiting Task resumes; an ended chat's approval starts its
 * follow-up (`decideEndedChat`). Runs in `tx`.
 */
export const decideGrantRequest = async (
  input: DecideGrantRequestInput,
  deps: DecideGrantRequestDeps,
  tx: DbExecutor,
): Promise<Result<ActedOnTask, ResourceNotFoundError>> => {
  const { grantRequestId, approved, note } =
    decideGrantRequestInputSchema.parse(input);
  const request = await deps.grantRequestRepo.load(grantRequestId, tx);
  if (!request) {
    return Result.err(
      new ResourceNotFoundError("GrantRequest", grantRequestId),
    );
  }
  await requirePermissions(request, approved, deps, tx);
  const decision = {
    approved,
    note: note === undefined || note === "" ? null : note,
  };
  const ended = await lockEndedChat(request, deps, tx);
  if (ended) {
    return Result.ok(await decideEndedChat(ended, request, decision, deps, tx));
  }
  const { conversation, task, pending } = await lockPending(request, deps, tx);
  const now = deps.timeProvider.now();
  const decided = await deps.grantRequestRepo.save(
    decideChecked(pending, decision, deps, now),
    tx,
  );
  const granted = await deps.taskRepo.save(task.withGrants(approved, now), tx);
  await postConversationSystemMessage(
    conversation,
    {
      body: decisionMessage(await actorName(deps, tx), decided),
      grantRequestId: decided.id,
    },
    (current, at) => current.acceptPersonMessage(at),
    { ...deps, actorId: deps.userAuthz.actorId },
    tx,
  );
  await resume(granted, deps, tx);
  return Result.ok({ conversationId: conversation.id });
};

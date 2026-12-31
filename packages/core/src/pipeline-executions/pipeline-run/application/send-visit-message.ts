import {
  CoreValidationError,
  InvariantViolationError,
} from "@scarn/core/lib/errors";
import { assertNever } from "@scarn/core/lib/assert-never";
import { Result } from "@scarn/core/lib/result";
import type { StepDefinitionKind } from "@scarn/core/pipeline-definitions/step-definition/contracts/step-definition-terms";
import {
  sendVisitMessageInputSchema,
  type SendVisitMessageInput,
  type SendVisitMessageResult,
} from "../contracts/pipeline-run-contracts";
import { isRunFinished } from "../domain/engine/state";
import type { EngineEvent } from "../domain/engine/types";
import { runNotSettledError } from "./admit-next-attempt";
import type { AdvanceError, LoadedRun } from "./advance-pipeline-run";
import {
  commandUpdatedAt,
  runPipelineRunCommand,
  type PipelineRunCommandDeps,
} from "./command-pipeline-run";
import { conversationMessageContract } from "./get-conversation";
import {
  lockSteeredConversation,
  prepareSteer,
  type SteeredConversation,
} from "./steer-visit";

/**
 * The step kinds that run no agent, and so have no one to read a message,
 * named for the rejection: a code step runs a function, an MCP tool step
 * makes one tool call.
 */
const messagelessStepLabel = (kind: StepDefinitionKind): string | null => {
  switch (kind) {
    case "built_in":
    case "user_defined":
      return null;
    case "code":
      return "code steps";
    case "mcp_tool":
      return "MCP tool steps";
    default:
      return assertNever(kind);
  }
};

const rejectMessagelessStep = async (
  { version, history, tx }: LoadedRun,
  visitId: string,
  deps: PipelineRunCommandDeps,
): Promise<AdvanceError | null> => {
  const visit = history.visits.find((item) => item.id === visitId);
  if (!visit || visit.nodeKind !== "step") {
    return null;
  }
  const node = version.definitionJson.nodes[visit.nodeId];
  const stepDefinitionId =
    node?.kind === "step" ? version.stepDefinitionIdFor(node.step) : null;
  const stepDefinition = stepDefinitionId
    ? await deps.stepDefinitionRepo.load(stepDefinitionId, tx)
    : null;
  const label = stepDefinition
    ? messagelessStepLabel(stepDefinition.kind)
    : null;
  return label
    ? new CoreValidationError(
        `Messages can't be sent to ${label}`,
        "PIPELINE_RUN_MESSAGE_CODE_STEP",
      )
    : null;
};

/**
 * `decide` refuses an unsettled run too, but only after `prepareSteer` has
 * cancelled the conversation's live Tasks.
 */
const rejectUnsettledRun = ({ run }: LoadedRun): AdvanceError | null =>
  isRunFinished(run.toRunInfo()) ? null : runNotSettledError(run);

/**
 * Steers a step visit (decisions 19–21 of
 * `docs/plans/conversations-never-end.md`): reruns it with a user's message,
 * in one transaction. The rerun's Task joins the steered Task's
 * conversation (opened if it never handed over), following its newest Task,
 * and the message is stored there as an undelivered `kind: steer` message.
 * The run must have settled (`PIPELINE_RUN_NOT_SETTLED` otherwise) and the
 * steer starts its next attempt; a follow-up still running or waiting in the
 * conversation is cancelled. A schedule or event rule with no free place for
 * the run refuses it with `PIPELINE_RUN_LIMIT_REACHED`. A group of the step that's full refuses it with
 * `ConcurrencyGroupFullError` (409) before anything changes. Only step visits
 * of agent steps accept messages; code and MCP tool steps are rejected with
 * `PIPELINE_RUN_MESSAGE_CODE_STEP`.
 */
export const sendVisitMessage = async (
  input: SendVisitMessageInput,
  deps: PipelineRunCommandDeps,
): Promise<Result<SendVisitMessageResult, AdvanceError>> => {
  const parsed = sendVisitMessageInputSchema.parse(input);
  const event: EngineEvent = {
    type: "rerun_from",
    visitId: parsed.visitId,
    userId: deps.userAuthz.actorId,
    message: parsed.body,
  };
  let steered: SteeredConversation | null = null;
  const outcome = await runPipelineRunCommand(
    parsed.pipelineExecutionId,
    {
      startsAttempt: true,
      event: async (run, tx) => {
        const locked = await lockSteeredConversation(
          run,
          parsed.visitId,
          deps,
          tx,
        );
        if (!locked.ok) {
          return locked;
        }
        steered = locked.value;
        return Result.ok(event);
      },
      verify: (advanced) =>
        advanced.messages.length > 0
          ? null
          : new CoreValidationError(
              "The rerun didn't queue a Task to carry the message",
              "PIPELINE_RUN_MESSAGE_NOT_QUEUED",
            ),
      options: {
        check: async (loaded) =>
          (await rejectMessagelessStep(loaded, parsed.visitId, deps)) ??
          rejectUnsettledRun(loaded),
        steer: (loaded) =>
          steered
            ? prepareSteer(loaded, steered, parsed.quoteText ?? null, deps)
            : Promise.resolve(null),
      },
    },
    deps,
  );
  if (!outcome.ok) {
    return outcome;
  }
  const [message] = outcome.value.messages;
  if (!message) {
    throw new InvariantViolationError(
      "A verified message rerun returned no message",
      "PIPELINE_RUN_MESSAGE_MISSING",
    );
  }
  const usernames = await deps.usernameReader.loadUsernamesByUserId(
    message.authorUserId ? [message.authorUserId] : [],
    deps.dbExecutor,
  );
  return Result.ok({
    message: conversationMessageContract(message, usernames),
    updatedAt: commandUpdatedAt(outcome.value.run),
  });
};

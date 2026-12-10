import { desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { tasks } from "@/lib/db/schema";
import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { buildAgentStepDefinitionPayload } from "tests/pipeline-definitions/pipeline-test-support";
import { unwrapAsync } from "tests/utils";
import {
  PIPELINE_STEP_MAX_TURNS,
  type Claim,
} from "./pipeline-run-test-support";
import { createQuestionHarness } from "./question-test-support";

/**
 * A question harness plus the conversation calls: a one-step pipeline, a
 * conversation step definition (no result schema, with turns), a run whose first
 * attempt hands over, and the conversation routes.
 */
export const createConversationHarness = (
  name: string,
  options?: Parameters<typeof createQuestionHarness>[1],
) => {
  const questionHarness = createQuestionHarness(name, options);
  const { harness, headers } = questionHarness;
  let conversationStepKey: string | undefined;

  const setUp = async () => {
    await harness.setUp();
    const stepDefinition = await unwrapAsync(
      harness.apiClient.api["step-definitions"].post(
        {
          ...buildAgentStepDefinitionPayload(harness.requireSetup().projectId),
          resultSchemaJson: null,
          maxTurns: PIPELINE_STEP_MAX_TURNS,
        },
        { headers: headers() },
      ),
    );
    if (stepDefinition.resultSchemaJson !== null) {
      throw new Error("Expected a conversation step definition");
    }
    conversationStepKey = stepDefinition.key;
  };

  const requireConversationStepKey = () => {
    if (!conversationStepKey) {
      throw new Error("Expected setup to complete");
    }
    return conversationStepKey;
  };

  const documentFor = (stepKey: string): PipelineDocument => ({
    schemaVersion: 1,
    key: harness.uniqueKey("conversations"),
    start: { to: "evaluate" },
    nodes: {
      evaluate: {
        kind: "step",
        step: stepKey,
        next: { routes: [{ to: "done" }] },
      },
      done: { kind: "succeed" },
    },
  });

  const yieldTask = async (claimed: Claim, message: string) =>
    await unwrapAsync(
      harness.apiClient.api["task-runs"]({
        taskRunId: claimed.taskId,
      }).yields.post(
        {
          claimToken: claimed.claimToken,
          message,
          workBranch: "scarn/evaluate-1",
        },
        { headers: headers() },
      ),
    );

  const routes = (conversationId: UuidV7) =>
    harness.apiClient.api.conversations({ conversationId });

  const getConversation = async (conversationId: UuidV7) =>
    await unwrapAsync(routes(conversationId).get({ headers: headers() }));

  const reply = (
    conversationId: UuidV7,
    body: string,
    authHeaders = headers(),
  ) => routes(conversationId).messages.post({ body }, { headers: authHeaders });

  /** Finish (`POST /tasks/:taskId/finish`) on the conversation's latest Task. */
  const finish = async (conversationId: UuidV7, authHeaders = headers()) => {
    const [latest] = await getDb()
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.conversationId, conversationId))
      .orderBy(desc(tasks.createdAt), desc(tasks.id))
      .limit(1);
    if (!latest) {
      throw new Error(`Conversation ${conversationId} has no Task`);
    }
    return await harness.apiClient.api
      .tasks({ taskId: latest.id })
      .finish.post(undefined, { headers: authHeaders });
  };

  /** Starts a run of `stepKey` whose first attempt hands the conversation over. */
  const startHandedOverRun = async (
    stepKey = harness.requireSetup().stepKey,
    message = "Should the fix target v1 or v2 of the client?",
  ) => {
    const started = await harness.startRun(documentFor(stepKey));
    const executionId = started.executionId;
    const workItemId = parseUuidV7(started.workItemId);
    const claimed = await harness.claimOne(workItemId);
    await yieldTask(claimed, message);
    const visit = harness.visitOf(
      await harness.getRun(executionId),
      "evaluate",
    );
    if (!visit.conversationId) {
      throw new Error("Expected a conversation");
    }
    return {
      executionId,
      workItemId,
      claimed,
      visitId: visit.id,
      conversationId: visit.conversationId,
    };
  };

  return {
    ...questionHarness,
    setUp,
    requireConversationStepKey,
    documentFor,
    yieldTask,
    routes,
    getConversation,
    reply,
    finish,
    startHandedOverRun,
  };
};

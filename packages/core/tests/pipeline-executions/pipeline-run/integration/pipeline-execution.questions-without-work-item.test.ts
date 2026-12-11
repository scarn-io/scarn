import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { serialTest, unwrapAsync } from "tests/utils";
import { createPipelineFromDocument } from "tests/pipeline-definitions/pipeline-test-support";
import { getDb } from "@/lib/db";
import { nodeVisitQuestions, workItemComments } from "@/lib/db/schema";
import { createPipelineRun } from "@/pipeline-executions/pipeline-run/application/create-pipeline-run";
import { createQuestionHarness } from "./question-test-support";

describe("pipeline execution questions: runs with no work item", () => {
  const { harness, headers, answerRoute, memberWith, replyDocument } =
    createQuestionHarness("pipeline-run-questions-no-work-item");

  beforeAll(async () => {
    await harness.setUp();
  });

  const startWaitingRun = async () => {
    const { projectId, userId } = harness.requireSetup();
    const definition = await createPipelineFromDocument(
      harness.apiClient,
      headers(),
      projectId,
      replyDocument(),
    );
    const started = await createPipelineRun(
      {
        projectId,
        pipeline: parseUuidV7(definition.id),
        workItemId: null,
        input: {},
        startedBy: "actor",
      },
      {
        ...harness.appContext,
        userAuthz: harness.appContext.createUserAuthorizationService(userId),
      },
    );
    if (!started.ok) {
      throw started.error;
    }
    const executionId = started.value.id;
    const [claimed] = await harness.claim(null);
    if (!claimed) {
      throw new Error("Expected a claim");
    }
    await harness.complete(claimed, "succeeded", {
      quality: 0.05,
      missingDetails: ["Which browser were you using?"],
    });
    const waiting = await harness.getRun(executionId);
    const [question] = harness.visitOf(waiting, "ask-for-details").questions;
    if (!question) {
      throw new Error("Expected a question");
    }
    return { executionId, question };
  };

  serialTest(
    "the question keeps its text on the run, with no comment",
    async () => {
      const { question } = await startWaitingRun();

      expect(question).toEqual({
        questionId: question.questionId,
        commentId: null,
        status: "open",
        body: expect.stringContaining(
          "Which browser were you using?",
        ) as string,
        answerBody: null,
      });
    },
    30_000,
  );

  serialTest(
    "answering stores the answer on the question and resumes the run",
    async () => {
      const { executionId, question } = await startWaitingRun();

      const answered = await unwrapAsync(
        answerRoute(executionId, question.questionId, "Firefox"),
      );

      expect(answered).toEqual({
        questionId: question.questionId,
        pipelineExecutionId: executionId,
        body: "Firefox",
        commentId: null,
      });
      const resumed = await harness.getRun(executionId);
      expect(resumed).toMatchObject({ runStatus: "active", waitingFor: null });
      expect(
        resumed.visits.find((visit) => visit.nodeId === "ask-for-details"),
      ).toMatchObject({
        status: "succeeded",
        result: { replied: true, body: "Firefox", commentId: null },
        questions: [
          {
            questionId: question.questionId,
            commentId: null,
            status: "answered",
            answerBody: "Firefox",
          },
        ],
      });
      const [stored] = await getDb()
        .select()
        .from(nodeVisitQuestions)
        .where(
          eq(nodeVisitQuestions.id, parseUuidV7(question.questionId)),
        );
      expect(stored).toMatchObject({
        answerBody: "Firefox",
        answerCommentId: null,
      });
      expect(
        await getDb()
          .select({ id: workItemComments.id })
          .from(workItemComments)
          .where(
            eq(workItemComments.projectId, harness.requireSetup().projectId),
          ),
      ).toEqual([]);

      const [next] = await harness.claim(null);
      if (!next) {
        throw new Error("Expected the evaluate step to run again");
      }
      const task = await harness.getTaskRun(next.taskId);
      expect(task.inputJson).toMatchObject({ reply: "Firefox" });
    },
    30_000,
  );

  serialTest(
    "answering without a comment needs executions:write",
    async () => {
      const { executionId, question } = await startWaitingRun();

      const refused = await answerRoute(
        executionId,
        question.questionId,
        "Safari",
        await memberWith("read"),
      );
      expect(refused.error?.status).toBe(403);

      await unwrapAsync(
        answerRoute(
          executionId,
          question.questionId,
          "Safari",
          await memberWith("write"),
        ),
      );
      const [next] = await harness.claim(null);
      if (next) {
        await harness.complete(next, "succeeded", { quality: 1 });
      }
    },
    30_000,
  );
});

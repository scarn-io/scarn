import { beforeAll, describe, expect } from "bun:test";
import { serialTest, unwrapAsync } from "tests/utils";
import { createQuestionHarness } from "./question-test-support";

describe("pipeline execution questions: guards", () => {
  const {
    harness,
    headers,
    listQuestions,
    listComments,
    answerRoute,
    startWaitingRun,
  } = createQuestionHarness("pipeline-run-question-commands");

  beforeAll(async () => {
    await harness.setUp();
  });

  serialTest(
    "an open question's comment can't be edited or deleted",
    async () => {
      const { executionId, workItemId, questionId, commentId } =
        await startWaitingRun();
      const commentRoutes = harness.apiClient.api["work-item-comments"]({
        commentId,
      });

      const edited = await commentRoutes.patch(
        { body: "edited" },
        { headers: headers() },
      );
      expect(edited.error?.status).toBe(422);
      expect(edited.error?.value).toMatchObject({
        code: "WORK_ITEM_COMMENT_QUESTION_OPEN",
      });
      const deleted = await commentRoutes.delete(undefined, {
        headers: headers(),
      });
      expect(deleted.error?.status).toBe(422);
      expect(deleted.error?.value).toMatchObject({
        code: "WORK_ITEM_COMMENT_QUESTION_OPEN",
      });
      expect(await listComments(workItemId)).toHaveLength(1);

      await unwrapAsync(answerRoute(executionId, questionId, "Chrome"));
      expect(
        await unwrapAsync(
          commentRoutes.delete(undefined, { headers: headers() }),
        ),
      ).toBe(1);
      expect(await listComments(workItemId)).toHaveLength(0);
      expect(await listQuestions(workItemId)).toEqual([]);
    },
    30_000,
  );
});

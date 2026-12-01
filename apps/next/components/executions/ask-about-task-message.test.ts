import { describe, expect, test } from "bun:test";
import { CONVERSATION_MESSAGE_BODY_MAX_LENGTH } from "@scarn/api/frontend-contracts";
import {
  askAboutTaskMessage,
  askQuestionMaxLength,
} from "./ask-about-task-message";

const taskId = "019a0000-0000-7000-8000-000000000001";

describe("askAboutTaskMessage", () => {
  test("names the Task, the step and its work branch above the question", () => {
    expect(
      askAboutTaskMessage({
        taskId,
        stepName: "Review",
        workBranch: "scarn/review-abc123",
        question: "  Why did it skip the tests?  ",
      }),
    ).toBe(
      [
        `About Task ${taskId} (Review), work branch scarn/review-abc123.`,
        "Read it with scarn-get-task and scarn-get-task-transcript.",
        "",
        "Why did it skip the tests?",
      ].join("\n"),
    );
  });

  test("leaves the branch out when the step committed nothing", () => {
    expect(
      askAboutTaskMessage({
        taskId,
        stepName: "Review",
        workBranch: null,
        question: "What did it find?",
      }),
    ).toBe(
      [
        `About Task ${taskId} (Review).`,
        "Read it with scarn-get-task and scarn-get-task-transcript.",
        "",
        "What did it find?",
      ].join("\n"),
    );
  });

  test("keeps the whole message within the conversation body limit", () => {
    const context = { taskId, stepName: "Review", workBranch: "work/fix" };
    const max = askQuestionMaxLength(context);
    expect(max).toBeLessThan(CONVERSATION_MESSAGE_BODY_MAX_LENGTH);

    const fits = askAboutTaskMessage({ ...context, question: "a".repeat(max) });
    expect(fits.length).toBe(CONVERSATION_MESSAGE_BODY_MAX_LENGTH);

    const tooLong = askAboutTaskMessage({
      ...context,
      question: "a".repeat(max + 50),
    });
    expect(tooLong.length).toBe(CONVERSATION_MESSAGE_BODY_MAX_LENGTH);
  });
});

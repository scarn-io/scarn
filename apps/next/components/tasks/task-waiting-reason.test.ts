import { describe, expect, test } from "bun:test";
import type { Grant } from "@scarn/core/tasks/task/contracts/grants";
import {
  REPO_WRITE_WAIT_THRESHOLD_MS,
  REPO_WRITE_WAITING_TEXT,
  taskWaitingReason,
} from "./task-waiting-reason";

const repoWrite: Grant = { resource: "repo", action: "write", scope: "self" };
const readSelf: Grant = { resource: "workItem", action: "read", scope: "self" };
const queuedAt = "2026-10-01T12:00:00.000Z";
const past = Date.parse(queuedAt) + REPO_WRITE_WAIT_THRESHOLD_MS;

describe("taskWaitingReason", () => {
  test("a run queued past the threshold whose Task holds the repo grant waits for a code writer", () => {
    expect(
      taskWaitingReason(
        { grants: [readSelf, repoWrite] },
        [{ status: "queued", createdAt: queuedAt }],
        past,
      ),
    ).toBe(REPO_WRITE_WAITING_TEXT);
  });

  test("before the threshold there is no reason", () => {
    expect(
      taskWaitingReason(
        { grants: [repoWrite] },
        [{ status: "queued", createdAt: queuedAt }],
        past - 1,
      ),
    ).toBeNull();
  });

  test("a Task without the repo grant has no reason", () => {
    expect(
      taskWaitingReason(
        { grants: [readSelf] },
        [{ status: "queued", createdAt: queuedAt }],
        past,
      ),
    ).toBeNull();
  });

  test.each(["running", "failed", "succeeded"] as const)(
    "a latest run that is %s has no reason",
    (status) => {
      expect(
        taskWaitingReason(
          { grants: [repoWrite] },
          [
            { status: "queued", createdAt: queuedAt },
            { status, createdAt: queuedAt },
          ],
          past,
        ),
      ).toBeNull();
    },
  );

  test("a Task with no runs has no reason", () => {
    expect(taskWaitingReason({ grants: [repoWrite] }, [], past)).toBeNull();
  });
});

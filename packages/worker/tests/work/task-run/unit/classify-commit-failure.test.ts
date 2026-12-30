import { describe, expect, test } from "bun:test";
import { GitCommandError } from "../../../../src/runtime/runtime-service/infra/git-failure";
import { buildTaskRunFailurePayload } from "../../../../src/work/task-run/application/build-task-run-failure-payload";
import { CommitNotFoundError } from "../../../../src/work/task-run/application/commit-not-found-error";
import { rethrowCommitFailure } from "../../../../src/work/task-run/infra/classify-branch-failure";

const SHA = "a".repeat(40);
const NOT_OUR_REF = `fatal: remote error: upload-pack: not our ref ${SHA}`;

function rethrown(error: Error): unknown {
  try {
    rethrowCommitFailure(error, SHA);
  } catch (caught) {
    return caught;
  }
}

describe("rethrowCommitFailure", () => {
  test.each([
    [NOT_OUR_REF, 128],
    [`error: Server does not allow request for unadvertised object ${SHA}`, 1],
  ])("the remote's refusal is CommitNotFound: %s", (stderr, exitCode) => {
    expect(
      rethrown(new GitCommandError("fetch", stderr, exitCode)),
    ).toBeInstanceOf(CommitNotFoundError);
  });

  test.each([
    new Error(NOT_OUR_REF),
    new GitCommandError("timeout", NOT_OUR_REF, null),
    new GitCommandError(
      "other commit",
      `fatal: remote error: upload-pack: not our ref ${"b".repeat(40)}`,
      128,
    ),
    new GitCommandError(
      "auth",
      "fatal: Authentication failed for 'https://github.com/acme/web.git/'",
      128,
    ),
    new GitCommandError(
      "network",
      "fatal: unable to access 'https://github.com/acme/web.git/': Could not resolve host: github.com",
      128,
    ),
    new GitCommandError(
      "network after refusal",
      `${NOT_OUR_REF}\nfatal: early EOF`,
      128,
    ),
    new GitCommandError("corrupt", "fatal: bad object HEAD", 128),
  ])("keeps any other failure: %p", (error) => {
    expect(rethrown(error)).toBe(error);
  });
});

test("CommitNotFound reaches the server under its catchable name", () => {
  expect(
    buildTaskRunFailurePayload(new CommitNotFoundError(SHA)).errorJson,
  ).toEqual({
    name: "Scarn.CommitNotFound",
    code: "SCARN_COMMIT_NOT_FOUND",
    message: `Commit ${SHA} was not found on origin.`,
  });
});

/**
 * Decision 6's end-of-run rule for a chat run, over raw git outputs, and the
 * branch fields completion and yield send from it.
 */
import { describe, expect, test } from "bun:test";
import {
  decidePushedChatBranch,
  endOfRunBranchFields,
  parseLsRemoteCommit,
} from "../../../../src/work/task-run/application/decide-pushed-chat-branch";

const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);

describe("decidePushedChatBranch", () => {
  test("reports a named branch other than the base that is on the remote at HEAD", () => {
    expect(
      decidePushedChatBranch({
        headRef: "feat/a\n",
        headCommit: `${HEAD}\n`,
        baseBranch: "main",
        remoteCommit: HEAD,
      }),
    ).toEqual({ workBranch: "feat/a", headCommit: HEAD });
  });

  test.each([
    ["detached HEAD", "HEAD", HEAD],
    ["HEAD on the base branch", "main", HEAD],
    ["a branch never pushed", "feat/a", null],
    ["a branch pushed at another commit", "feat/a", OTHER],
  ])("reports nothing for %s", (_label, headRef, remoteCommit) => {
    expect(
      decidePushedChatBranch({
        headRef,
        headCommit: HEAD,
        baseBranch: "main",
        remoteCommit,
      }),
    ).toBeNull();
  });
});

describe("parseLsRemoteCommit", () => {
  test("picks the exact ref's sha", () => {
    const output = `${OTHER}\trefs/heads/feat/a-old\n${HEAD}\trefs/heads/feat/a\n`;
    expect(parseLsRemoteCommit(output, "feat/a")).toBe(HEAD);
  });

  test("is null when the ref is not listed", () => {
    expect(parseLsRemoteCommit("", "feat/a")).toBeNull();
  });
});

describe("endOfRunBranchFields", () => {
  const base = { workBranch: "scarn/step", createdFromBranch: "main" };

  test("a chat run sends the pushed branch and its commit", async () => {
    expect(
      await endOfRunBranchFields(
        {
          ...base,
          readPushedChatBranch: () =>
            Promise.resolve({ workBranch: "feat/a", headCommit: HEAD }),
        },
        false,
      ),
    ).toEqual({
      workBranch: "feat/a",
      createdFromBranch: null,
      headCommit: HEAD,
    });
  });

  test("a chat run with nothing pushed sends a null branch and no commit", async () => {
    expect(
      await endOfRunBranchFields(
        { ...base, readPushedChatBranch: () => Promise.resolve(null) },
        false,
      ),
    ).toEqual({ workBranch: null, createdFromBranch: null });
  });

  test("a chat run whose branch read fails sends nothing", async () => {
    expect(
      await endOfRunBranchFields(
        {
          ...base,
          readPushedChatBranch: () => Promise.reject(new Error("offline")),
        },
        false,
      ),
    ).toEqual({ workBranch: null, createdFromBranch: null });
  });

  test("other runs send their work branch unless its push failed", async () => {
    expect(await endOfRunBranchFields(base, false)).toEqual(base);
    expect(await endOfRunBranchFields(base, true)).toEqual({
      workBranch: null,
      createdFromBranch: "main",
    });
  });
});

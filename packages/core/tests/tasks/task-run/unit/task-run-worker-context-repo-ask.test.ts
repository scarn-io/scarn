import { describe, expect, test } from "bun:test";
import { workItemPrompt } from "@scarn/sdk/steps/work-item-features";
import { REPO_WRITE_GRANT } from "@/tasks/task/domain/grants";
import { type Grant } from "@/tasks/task/contracts/grants";
import { reportedHead } from "@/tasks/task/domain/base-commit";
import { chatHeadCommit } from "@/tasks/task-run/application/chat-head-commit";
import {
  buildChatInstructionLines,
  buildChatTurnPreamble,
  buildDesignerPromptLines,
  buildRepoAskPromptLines,
  chatCheckoutBranch,
  chatOpeningLine,
  type ChatRepoContext,
} from "@/tasks/task-run/application/task-run-worker-context-repo-ask";
import { BUILT_IN_CHAT_CONFIG } from "@/conversations/chat-config/domain/chat-config";

const SHA = "c".repeat(40);
const PUSH_LINE =
  "To change code, create a feature branch, commit and push it. Never push the base branch. Name the branch in your answer.";

const context = (
  overrides: Partial<ChatRepoContext> = {},
): ChatRepoContext => ({
  taskRunId: "run-1",
  gitUrl: "https://example.test/repo.git",
  baseBranch: "main",
  configuredBaseBranch: null,
  baseCommit: SHA,
  grants: [],
  grantRequests: false,
  designer: false,
  ...overrides,
});

describe("chat framing work item lines", () => {
  const NO_WORK_ITEMS = "Do not create, change or close work items.";

  test("with no grants, the agent may not touch work items", () => {
    expect(buildRepoAskPromptLines(context())).toContain(NO_WORK_ITEMS);
  });

  test("each grant adds its workItemPrompt section, in the preamble too", () => {
    const create: Grant = {
      resource: "workItem",
      action: "create",
      scope: "project",
      labels: ["intake"],
    };
    const read: Grant = {
      resource: "workItem",
      action: "read",
      scope: "project",
    };
    const lines = buildRepoAskPromptLines(context({ grants: [read, create] }));
    const text = lines.join("\n");
    expect(lines).not.toContain(NO_WORK_ITEMS);
    expect(text).toContain(workItemPrompt(read));
    expect(text).toContain(workItemPrompt(create));
    expect(buildChatTurnPreamble(context({ grants: [create] }))).toContain(
      workItemPrompt(create),
    );
  });
});

describe("chat framing git lines", () => {
  const ASK_LINE =
    "You can't push. If the change needs pushing, ask for access.";

  test("holding the repo grant asks for a pushed, named feature branch", () => {
    const lines = buildRepoAskPromptLines(
      context({ grants: [REPO_WRITE_GRANT], grantRequests: true }),
    );
    expect(lines).toContain(PUSH_LINE);
    expect(lines).not.toContain(ASK_LINE);
    expect(lines.join("\n")).not.toContain("can't be pushed");
  });

  test("without the repo grant, a chat that may ask is told to ask for access", () => {
    const lines = buildRepoAskPromptLines(context({ grantRequests: true }));
    expect(lines).toContain(ASK_LINE);
    expect(lines).not.toContain(PUSH_LINE);
  });

  test("without the repo grant or requests, changes can't be pushed and are proposed", () => {
    const lines = buildRepoAskPromptLines(context());
    expect(lines.join("\n")).toContain(
      "can't be pushed, so propose them instead",
    );
    expect(lines).not.toContain(PUSH_LINE);
    expect(lines).not.toContain(ASK_LINE);
  });

  test("the turn preamble carries the same line and the checked-out branch", () => {
    const preamble = buildChatTurnPreamble(
      context({ grants: [REPO_WRITE_GRANT], baseBranch: "feat/a" }),
    );
    expect(preamble).toContain(PUSH_LINE);
    expect(preamble).toContain(`branch feat/a, commit ${SHA}`);
  });

  test("names the configured base branch when it is still a template", () => {
    const lines = buildRepoAskPromptLines(
      context({
        baseBranch: null,
        baseCommit: null,
        configuredBaseBranch: "{{env.BRANCH}}",
      }),
    );
    expect(lines[0]).toContain("branch the chat's configured base branch");
  });
});

describe("designer chat framing", () => {
  test("a designer chat gets the designer lines, not the repo-ask lines", () => {
    const designer = context({ designer: true });
    expect(buildChatInstructionLines(designer)).toEqual(
      buildDesignerPromptLines(designer),
    );
    const text = buildChatTurnPreamble(designer);
    expect(text).toContain("What you deliver is a draft pipeline.");
    expect(text).toContain(`branch main, commit ${SHA}`);
    expect(text).not.toContain("propose them instead");
    expect(text).not.toContain("Cite files");
    expect(chatOpeningLine(designer, "p-1")).toBe(
      "You are designing a Scarn pipeline in the web builder for project p-1.",
    );
  });

  test("a normal chat keeps the repo-ask lines", () => {
    expect(buildChatInstructionLines(context())).toEqual(
      buildRepoAskPromptLines(context()),
    );
    expect(chatOpeningLine(context(), "p-1")).toBe(
      "You are answering questions in a Scarn repo conversation for project p-1.",
    );
  });
});

describe("chatCheckoutBranch", () => {
  test("the run's own base branch wins", () => {
    expect(chatCheckoutBranch("feat/a", "develop")).toBe("feat/a");
  });

  test("a first turn takes the configured base branch", () => {
    expect(chatCheckoutBranch(null, "develop")).toBe("develop");
  });

  test("a templated configured branch is left to the worker", () => {
    expect(chatCheckoutBranch(null, "{{env.BRANCH}}")).toBeNull();
    expect(chatCheckoutBranch(null, null)).toBeNull();
  });
});

describe("reportedHead", () => {
  test("a run that reported its branch and commit continues there", () => {
    expect(reportedHead({ workBranch: "feat/a", headCommit: SHA })).toEqual({
      baseBranch: "feat/a",
      baseCommit: SHA,
    });
  });

  test("a run without a reported commit gives nothing", () => {
    expect(reportedHead({ workBranch: "feat/a", headCommit: null })).toBeNull();
    expect(reportedHead(undefined)).toBeNull();
  });
});

describe("chatHeadCommit", () => {
  test("kept for a chat run that reported its work branch", () => {
    expect(
      chatHeadCommit(
        { chatConfig: BUILT_IN_CHAT_CONFIG },
        { workBranch: "feat/a", headCommit: SHA },
      ),
    ).toBe(SHA);
  });

  test("ignored without a work branch or for a Task that isn't a chat", () => {
    expect(
      chatHeadCommit(
        { chatConfig: BUILT_IN_CHAT_CONFIG },
        { workBranch: null, headCommit: SHA },
      ),
    ).toBeNull();
    expect(
      chatHeadCommit(
        { chatConfig: null },
        { workBranch: "scarn/x", headCommit: SHA },
      ),
    ).toBeNull();
  });
});

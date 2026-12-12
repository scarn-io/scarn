/**
 * The whole prompt a designer chat's first turn receives (Phase 14 of
 * `docs/plans/pipeline-builder.md`): the built-in designer instructions,
 * the `features.designer` framing and the project catalog, against a fixed
 * project, so any change to what the designer reads shows in review.
 */
import { describe, expect, test } from "bun:test";
import { DESIGNER_CHAT_PROMPT } from "@/conversations/conversation/domain/designer-chat-prompt";
import { buildChatPromptText } from "@/tasks/task-run/application/task-run-worker-context-chat-prompt";
import type { ChatRepoContext } from "@/tasks/task-run/application/task-run-worker-context-repo-ask";
import type { DesignerCatalog } from "@/tasks/task-run/application/task-run-worker-context-designer-catalog";

const PROJECT_ID = "0193a000-0000-7000-8000-000000000001";
const TASK_RUN_ID = "0193a000-0000-7000-8000-000000000002";

const CHAT: ChatRepoContext = {
  taskRunId: TASK_RUN_ID,
  gitUrl: "https://github.com/acme/shop.git",
  baseBranch: "main",
  configuredBaseBranch: null,
  baseCommit: "4f2a9c1",
  gitCredentials: "none",
  grants: [{ resource: "pipelineDraft", action: "create", scope: "project" }],
  designer: true,
};

const CATALOG: DesignerCatalog = {
  steps: [
    {
      key: "triage_bug",
      name: "Triage bug",
      description: "Labels a bug report.",
      kind: "user_defined",
      input: { properties: ["issue", "repo"], required: ["issue"] },
      result: { properties: ["label"], required: ["label"] },
      sideEffects: true,
    },
    {
      key: "summarize",
      name: "Summarize",
      description: null,
      kind: "code",
      input: { properties: [], required: [] },
      result: { properties: ["summary"], required: [] },
      sideEffects: false,
    },
  ],
  pipelines: [
    {
      key: "bug_triage",
      title: "Bug triage",
      input: { properties: ["issue"], required: ["issue"] },
    },
  ],
  automations: [
    {
      key: "on_new_bug",
      title: "Triage new bugs",
      scope: "project",
      enabled: true,
      starts: ["pipeline bug_triage"],
    },
  ],
};

describe("designer chat prompt", () => {
  test("a designer chat's first turn: instructions, designer framing and catalog", () => {
    const text = buildChatPromptText({
      prompt: DESIGNER_CHAT_PROMPT,
      projectId: PROJECT_ID,
      taskRunId: TASK_RUN_ID,
      chat: CHAT,
      designerCatalog: CATALOG,
      continuation: {
        delivered: [
          {
            authorKind: "person",
            author: "ada",
            body: "When someone adds the urgent label, reproduce the bug and open a fix.",
          },
        ],
        thread: [
          {
            authorKind: "person",
            author: "ada",
            body: "When someone adds the urgent label, reproduce the bug and open a fix.",
          },
        ],
        omitted: 0,
        omittedAt: 0,
      },
    });

    expect(text).toMatchSnapshot();
  });
});

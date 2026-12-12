import { describe, expect } from "bun:test";
import { automationDocumentSchema } from "@scarn/sdk/contracts/automation-document";
import {
  resolveTargetArgs,
  resolveConversationKey,
  selectTargets,
  type GitHubEventContext,
  type SlackMentionEventContext,
} from "@/pipeline-definitions/automation/application/automation-event-context";
import { concurrentTest } from "tests/utils";
import v1SlackMentionFixture from "../fixtures/v1-slack-mention.json";
import v1GitHubFixture from "../fixtures/v1-github.json";

const document = automationDocumentSchema.parse(v1SlackMentionFixture.document);
const [rule] = document.rules;
if (rule === undefined) throw new Error("the fixture has a rule");

const mentionIn = (channelName: string): SlackMentionEventContext => ({
  event: "integrations.slack.mention",
  projectId: "project-1",
  mention: {
    text: "why does signup reject this address?",
    userId: "U1",
    userName: "dana",
    ts: "1700000000.000200",
  },
  thread: {
    key: "slack:T1:C1:1700000000.000100",
    channelId: "C1",
    channelName,
    threadTs: "1700000000.000100",
    isNew: false,
  },
});

describe("slack.mention event context", () => {
  concurrentTest("when reads event.thread", () => {
    const kinds = (channelName: string) =>
      selectTargets(rule, mentionIn(channelName)).map((target) => target.kind);
    expect(kinds("ops")).toEqual(["skip"]);
    expect(kinds("web-app")).toEqual(["pipeline"]);
  });

  concurrentTest("args read event.mention and event.thread", () => {
    expect(
      resolveTargetArgs(
        { request: "event.mention.text", threadKey: "event.thread.key" },
        mentionIn("web-app"),
      ),
    ).toEqual({
      request: "why does signup reject this address?",
      threadKey: "slack:T1:C1:1700000000.000100",
    });
  });
  concurrentTest("legacy Slack contexts still resolve refs", () => {
    expect(resolveTargetArgs({ text: "event.mention.text" }, {
      ...mentionIn("web-app"), event: "slack.mention",
    })).toEqual({ text: "why does signup reject this address?" });
  });
});

describe("GitHub event context", () => {
  const context: GitHubEventContext = {
    event: "integrations.github.issues",
    github: {
      event: "issues",
      action: "opened",
      deliveryId: "delivery-1",
      repo: { id: 42, fullName: "scarn/platform" },
    },
    payload: {
      issue: { node_id: "I_1", title: "Fix signup", user: { login: "dana" } },
    },
  };
  const githubRule = automationDocumentSchema.parse(v1GitHubFixture.document)
    .rules[0];
  if (githubRule === undefined || !("conversation" in githubRule)) {
    throw new Error("the GitHub fixture has an integration rule");
  }

  concurrentTest(
    "when selects targets using nested webhook payload refs",
    () => {
      expect(
        selectTargets(githubRule, context).map((target) => target.kind),
      ).toEqual(["pipeline"]);
      expect(selectTargets(githubRule, { ...context, payload: {} })).toEqual([
        { kind: "skip" },
      ]);
    },
  );

  concurrentTest("args read envelope and nested payload", () => {
    expect(
      resolveTargetArgs(
        {
          title: "event.payload.issue.title",
          repo: "event.github.repo.fullName",
          id: "event.github.repo.id",
        },
        context,
      ),
    ).toEqual({ title: "Fix signup", repo: "scarn/platform", id: 42 });
  });
  concurrentTest("GitHub rules select only the first matching route even for legacy all", () => {
    const legacyRule = {
      ...githubRule,
      next: {
        match: "all",
        routes: [
          { kind: "pipeline", to: "first" },
          { kind: "pipeline", to: "second" },
        ],
      },
    } as unknown as Parameters<typeof selectTargets>[0];
    expect(selectTargets(legacyRule, context)).toEqual([
      { kind: "pipeline", to: "first" },
    ]);
  });

  concurrentTest(
    "conversation keys resolve refs, literals and concat deterministically",
    () => {
      expect(resolveConversationKey(githubRule.conversation, context)).toBe(
        "github:scarn/platform:I_1",
      );
      expect(resolveConversationKey(githubRule.conversation, context)).toBe(
        "github:scarn/platform:I_1",
      );
      expect(
        resolveConversationKey({ key: "event.github.deliveryId" }, context),
      ).toBe("delivery-1");
      expect(
        resolveConversationKey({ key: { value: "literal" } }, context),
      ).toBe("literal");
      expect(resolveConversationKey({ key: { concat: [] } }, context)).toBe("");
    },
  );

  concurrentTest(
    "missing/null keys are absent and non-string values are rejected",
    () => {
      expect(resolveConversationKey(undefined, context)).toBeNull();
      expect(
        resolveConversationKey({ key: "event.payload.missing" }, context),
      ).toBeNull();
      expect(
        resolveConversationKey(
          { key: "event.github.action" },
          {
            ...context,
            github: { ...context.github, action: null },
          },
        ),
      ).toBeNull();
      expect(
        resolveConversationKey(githubRule.conversation, {
          ...context,
          payload: {},
        }),
      ).toBeNull();
      expect(() =>
        resolveConversationKey({ key: "event.github.repo.id" }, context),
      ).toThrow("must resolve to strings");
    },
  );
});

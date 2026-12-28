import { describe, expect } from "bun:test";
import { automationDocumentSchema } from "@scarn/sdk/contracts/automation-document";
import {
  resolveTargetArgs,
  resolveConversationKey,
  resolveEventKey,
  selectTargets,
  type GitHubEventContext,
  type SlackEventContext,
} from "@/pipeline-definitions/automation/application/automation-event-context";
import { slackEnvelopeOf } from "@/integrations/slack-events/domain/slack-envelope";
import { concurrentTest } from "tests/utils";
import v1SlackMentionFixture from "../fixtures/v1-slack-mention.json";
import v1GitHubFixture from "../fixtures/v1-github.json";

const document = automationDocumentSchema.parse(v1SlackMentionFixture.document);
const [rule] = document.rules;
if (rule === undefined) throw new Error("the fixture has a rule");

const mentionIn = (
  channelId: string,
  overrides: { ts?: string; threadTs?: string | null } = {},
): SlackEventContext => {
  const ts = overrides.ts ?? "1700000000.000200";
  const threadTs =
    overrides.threadTs === undefined ? "1700000000.000100" : overrides.threadTs;
  return {
    event: "integrations.slack.mention",
    slack: slackEnvelopeOf({
      teamId: "T1",
      eventId: "Ev1",
      channelId,
      userId: "U1",
      ts,
      threadTs,
      text: "<@UBOT> why does signup reject this address?",
      botUserId: "UBOT",
    }),
    payload: {
      type: "app_mention",
      channel: channelId,
      ts,
      ...(threadTs === null ? {} : { thread_ts: threadTs }),
      blocks: [{ type: "rich_text" }],
    },
  };
};

describe("slack.mention event context", () => {
  concurrentTest("when reads event.slack.channelId", () => {
    const kinds = (channelId: string) =>
      selectTargets(rule, mentionIn(channelId)).map((target) => target.kind);
    expect(kinds("C1")).toEqual(["pipeline"]);
    expect(kinds("C2")).toEqual(["step"]);
  });

  concurrentTest("args read event.slack and event.payload", () => {
    expect(
      resolveTargetArgs(
        {
          request: "event.slack.text",
          threadTs: "event.slack.threadTs",
          team: "event.slack.teamId",
          eventId: "event.slack.eventId",
          userId: "event.slack.userId",
          ts: "event.slack.ts",
          type: "event.payload.type",
          block: "event.payload.blocks.0.type",
        },
        mentionIn("C1"),
      ),
    ).toEqual({
      request: "why does signup reject this address?",
      threadTs: "1700000000.000100",
      team: "T1",
      eventId: "Ev1",
      userId: "U1",
      ts: "1700000000.000200",
      type: "app_mention",
      block: "rich_text",
    });
  });

  concurrentTest("threadTs is the thread's root", () => {
    expect(
      mentionIn("C1", { ts: "1700000000.000300", threadTs: null }).slack
        .threadTs,
    ).toBe("1700000000.000300");
    expect(
      mentionIn("C1", {
        ts: "1700000000.000300",
        threadTs: "1700000000.000100",
      }).slack.threadTs,
    ).toBe("1700000000.000100");
  });

  concurrentTest("conversation and concurrency keys resolve", () => {
    if (!("conversation" in rule)) throw new Error("an integration rule");
    expect(resolveConversationKey(rule.conversation, mentionIn("C1"))).toBe(
      "slack:C1:1700000000.000100",
    );
    expect(
      rule.concurrency.key && resolveEventKey(rule.concurrency.key, mentionIn("C1")),
    ).toBe("slack:C1:1700000000.000100");
  });

  concurrentTest("legacy Slack contexts still resolve refs", () => {
    expect(
      resolveTargetArgs(
        { text: "event.slack.text" },
        { ...mentionIn("C1"), event: "slack.mention" },
      ),
    ).toEqual({ text: "why does signup reject this address?" });
  });

  concurrentTest("the removed event.mention and event.thread refs read nothing", () => {
    expect(
      resolveTargetArgs(
        { text: "event.mention.text", key: "event.thread.key" },
        mentionIn("C1"),
      ),
    ).toEqual({});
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

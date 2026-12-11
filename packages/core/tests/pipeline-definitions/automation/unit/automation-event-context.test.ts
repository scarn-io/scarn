import { describe, expect } from "bun:test";
import { automationDocumentSchema } from "@scarn/sdk/contracts/automation-document";
import {
  resolveTargetArgs,
  selectTargets,
  type SlackMentionEventContext,
} from "@/pipeline-definitions/automation/application/automation-event-context";
import { concurrentTest } from "tests/utils";
import v1SlackMentionFixture from "../fixtures/v1-slack-mention.json";

const document = automationDocumentSchema.parse(v1SlackMentionFixture.document);
const [rule] = document.rules;
if (rule === undefined) throw new Error("the fixture has a rule");

const mentionIn = (channelName: string): SlackMentionEventContext => ({
  event: "slack.mention",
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
});

import { describe, expect, test } from "bun:test";
import {
  validateAutomation,
  type AutomationCatalog,
} from "../../src/automations";
import { expectError } from "../pipelines/helpers";
import { catalog, project, research, wayfinder } from "./validate-fixtures";

describe("validateAutomation", () => {
  describe("slack.mention rules", () => {
    const mention = (args: object, when?: object) =>
      project([
        {
          key: "answer-mentions",
          event: "slack.mention",
          next: {
            routes: [
              {
                ...(when === undefined ? {} : { when }),
                kind: "pipeline",
                to: "slack-request",
                args,
              },
            ],
          },
        },
      ]);
    const slackCatalog: AutomationCatalog = {
      ...catalog,
      pipelines: new Map([
        ...catalog.pipelines,
        [
          "slack-request",
          {
            type: "object",
            properties: {
              request: { type: "string" },
              threadKey: { type: "string" },
              isNew: { type: "boolean" },
            },
            additionalProperties: false,
          },
        ],
      ]),
    };
    const at = "/rules/0/next/routes/0/args";

    test.concurrent(
      "accepts canonical Slack input while preserving legacy output",
      () => {
        const input = mention({ request: "event.mention.text" });
        const result = validateAutomation(
          {
            ...input,
            rules: input.rules.map((rule) => ({
              ...rule,
              event: "integrations.slack.mention",
            })),
          },
          slackCatalog,
        );
        expect(result.errors).toEqual([]);
        if (!result.ok) throw new Error("expected valid document");
        expect(result.document.rules[0]?.event).toBe("integrations.slack.mention");
      },
    );

    test.concurrent(
      "accepts event.mention and event.thread refs in args and when",
      () => {
        const result = validateAutomation(
          mention(
            {
              request: "event.mention.text",
              threadKey: "event.thread.key",
              isNew: "event.thread.isNew",
            },
            {
              all: [
                { path: "event.thread.channelName", op: "equal", value: "ops" },
                { path: "event.thread.isNew", op: "equal", value: true },
                { path: "event.mention.userId", op: "exists" },
                { path: "event.mention.userName", op: "exists" },
                { path: "event.mention.ts", op: "exists" },
                { path: "event.thread.channelId", op: "exists" },
                { path: "event.thread.threadTs", op: "exists" },
              ],
            },
          ),
          slackCatalog,
        );
        expect(result.errors).toEqual([]);
        expect(result.ok).toBe(true);
      },
    );

    test.concurrent("types event.thread refs", () => {
      const result = validateAutomation(
        mention({ request: "event.thread.isNew" }),
        slackCatalog,
      );
      expectError(result.errors, {
        path: `${at}/request`,
        code: "type_mismatch",
      });
    });

    test.concurrent("reports unknown props", () => {
      const thread = validateAutomation(
        mention({ threadKey: "event.thread.kee" }),
        slackCatalog,
      );
      expectError(thread.errors, {
        path: `${at}/threadKey`,
        code: "unknown_path",
        hint: 'Did you mean "event.thread.key"?',
      });
      const text = validateAutomation(
        mention({ request: "event.mention.body" }),
        slackCatalog,
      );
      expectError(text.errors, {
        path: `${at}/request`,
        code: "unknown_path",
      });
    });

    test.concurrent("rejects work-item refs with the no-work-item hint", () => {
      const result = validateAutomation(
        mention({ request: "event.workItem.title" }),
        slackCatalog,
      );
      expectError(result.errors, {
        path: `${at}/request`,
        code: "reference_not_allowed",
        hint: 'A integrations.slack.mention rule is about no work item; it has "event.mention", "event.thread"',
      });
    });

    test.concurrent("rejects event.schedule refs", () => {
      const result = validateAutomation(
        mention({ request: "event.schedule.key" }),
        slackCatalog,
      );
      expectError(result.errors, {
        path: `${at}/request`,
        code: "reference_not_allowed",
      });
    });

    test.concurrent(
      "event.mention and event.thread only exist on slack.mention rules",
      () => {
        const result = validateAutomation(
          wayfinder([research({ question: "event.mention.text" })]),
          catalog,
        );
        expectError(result.errors, {
          path: "/rules/0/next/routes/0/args/question",
          code: "reference_not_allowed",
          hint: '"event.mention" only exists on "integrations.slack.mention" rules',
        });
      },
    );

    test.concurrent("reports a step target as a schema error", () => {
      const result = validateAutomation(
        project([
          {
            key: "answer-mentions",
            event: "slack.mention",
            next: { routes: [{ kind: "step", to: "plan" }] },
          },
        ]),
        slackCatalog,
      );
      expectError(result.errors, {
        path: "/rules/0/next/routes/0/kind",
        code: "schema",
      });
    });
  });
});

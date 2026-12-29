import { describe, expect, test } from "bun:test";
import {
  validateAutomation,
  type AutomationCatalog,
} from "../../src/automations";
import { expectError } from "../pipelines/helpers";
import { catalog, project, research, wayfinder } from "./validate-fixtures";

describe("validateAutomation", () => {
  describe("Slack mention rules", () => {
    const mention = (args: object, when?: object) =>
      project([
        {
          key: "answer-mentions",
          event: "integrations.slack.mention",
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
              threadTs: { type: "string" },
              isNew: { type: "boolean" },
            },
            additionalProperties: false,
          },
        ],
      ]),
    };
    const at = "/rules/0/next/routes/0/args";

    test.concurrent(
      "normalizes the legacy event name to the integration name",
      () => {
        const input = mention({ request: "event.slack.text" });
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
      "accepts event.slack and event.payload refs in args and when",
      () => {
        const result = validateAutomation(
          mention(
            {
              request: "event.slack.text",
              threadTs: "event.slack.threadTs",
            },
            {
              all: [
                { path: "event.slack.channelId", op: "equal", value: "C1" },
                { path: "event.slack.teamId", op: "exists" },
                { path: "event.slack.eventId", op: "exists" },
                { path: "event.slack.userId", op: "exists" },
                { path: "event.slack.ts", op: "exists" },
                { path: "event.payload.channel_type", op: "equal", value: "im" },
              ],
            },
          ),
          slackCatalog,
        );
        expect(result.errors).toEqual([]);
        expect(result.ok).toBe(true);
      },
    );

    test.concurrent("types event.slack refs", () => {
      const result = validateAutomation(
        mention({ isNew: "event.slack.text" }),
        slackCatalog,
      );
      expectError(result.errors, {
        path: `${at}/isNew`,
        code: "type_mismatch",
      });
    });

    test.concurrent("reports unknown props", () => {
      const result = validateAutomation(
        mention({ threadTs: "event.slack.threadT" }),
        slackCatalog,
      );
      expectError(result.errors, {
        path: `${at}/threadTs`,
        code: "unknown_path",
        hint: 'Did you mean "event.slack.threadTs"?',
      });
    });

    test.concurrent.each(["event.mention.text", "event.thread.key"])(
      "rejects the removed ref %s",
      (ref) => {
        const result = validateAutomation(
          mention({ request: ref }),
          slackCatalog,
        );
        expectError(result.errors, {
          path: `${at}/request`,
          code: "unknown_path",
        });
      },
    );

    test.concurrent("rejects work-item refs with the no-work-item hint", () => {
      const result = validateAutomation(
        mention({ request: "event.workItem.title" }),
        slackCatalog,
      );
      expectError(result.errors, {
        path: `${at}/request`,
        code: "reference_not_allowed",
        hint: 'A integrations.slack.mention rule is about no work item; it has "event.slack", "event.payload"',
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
      "event.slack only exists on Slack mention rules",
      () => {
        const result = validateAutomation(
          wayfinder([research({ question: "event.slack.text" })]),
          catalog,
        );
        expectError(result.errors, {
          path: "/rules/0/next/routes/0/args/question",
          code: "reference_not_allowed",
          hint: '"event.slack" only exists on "integrations.slack.mention" rules',
        });
      },
    );

    test.concurrent("accepts a step target", () => {
      const result = validateAutomation(
        project([
          {
            key: "answer-mentions",
            event: "integrations.slack.mention",
            next: { routes: [{ kind: "step", to: "plan" }] },
          },
        ]),
        slackCatalog,
      );
      expect(result.errors).toEqual([]);
    });
  });
});

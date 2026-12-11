import { describe, expect, test } from "bun:test";
import {
  validateAutomation,
  type AutomationCatalog,
} from "../../src/automations";
import { expectError } from "../pipelines/helpers";
import { catalog, project, research, wayfinder } from "./validate-fixtures";

describe("validateAutomation", () => {
  describe("schedule rules", () => {
    const schedule = (args: object, when?: object) =>
      project([
        {
          key: "poll",
          event: "schedule",
          cron: "*/15 * * * *",
          next: {
            routes: [
              {
                ...(when === undefined ? {} : { when }),
                kind: "step",
                to: "poll",
                args,
              },
            ],
          },
        },
      ]);
    const scheduleCatalog: AutomationCatalog = {
      ...catalog,
      steps: {
        ...catalog.steps,
        poll: {
          inputSchema: {
            type: "object",
            properties: {
              key: { type: "string" },
              since: { type: ["string", "null"] },
              until: { type: "string" },
              timezone: { type: "string" },
            },
            additionalProperties: false,
          },
          resultSchema: { type: "object" },
          errors: [],
        },
      },
    };
    const at = "/rules/0/next/routes/0/args";

    test.concurrent("accepts event.schedule refs in args and when", () => {
      const result = validateAutomation(
        schedule(
          {
            key: "event.schedule.key",
            since: "event.schedule.previousScheduledFor",
            until: "event.schedule.scheduledFor",
            timezone: "event.schedule.timezone",
          },
          { path: "event.schedule.previousScheduledFor", op: "exists" },
        ),
        scheduleCatalog,
      );
      expect(result.errors).toEqual([]);
      expect(result.ok).toBe(true);
    });

    test.concurrent("types event.schedule refs", () => {
      const result = validateAutomation(
        schedule({ until: "event.schedule.previousScheduledFor" }),
        scheduleCatalog,
      );
      expectError(result.errors, {
        path: `${at}/until`,
        code: "type_mismatch",
      });
    });

    test.concurrent("reports unknown and work-item refs", () => {
      const unknown = validateAutomation(
        schedule({ until: "event.schedule.scheduledFro" }),
        scheduleCatalog,
      );
      expectError(unknown.errors, {
        path: `${at}/until`,
        code: "unknown_path",
        hint: 'Did you mean "event.schedule.scheduledFor"?',
      });
      const workItem = validateAutomation(
        schedule({ until: "event.workItem.title" }),
        scheduleCatalog,
      );
      expectError(workItem.errors, {
        path: `${at}/until`,
        code: "reference_not_allowed",
      });
    });

    test.concurrent("accepts a pipeline bound from event.schedule refs", () => {
      const result = validateAutomation(
        project([
          {
            key: "nightly",
            event: "schedule",
            cron: "0 2 * * *",
            next: {
              routes: [
                {
                  kind: "pipeline",
                  to: "triage",
                  args: {
                    ticket: { value: "NIGHTLY" },
                    summary: "event.schedule.key",
                  },
                },
              ],
            },
          },
        ]),
        catalog,
      );
      expect(result.errors).toEqual([]);
    });

    test.concurrent("event.schedule refs only exist on schedule rules", () => {
      const result = validateAutomation(
        wayfinder([research({ question: "event.schedule.key" })]),
        catalog,
      );
      expectError(result.errors, {
        path: "/rules/0/next/routes/0/args/question",
        code: "reference_not_allowed",
      });
    });

    test.concurrent(
      "reports a schedule rule's bad cron as a schema error",
      () => {
        const result = validateAutomation(
          project([
            {
              key: "poll",
              event: "schedule",
              cron: "0 0 L * *",
              next: { routes: [{ kind: "skip" }] },
            },
          ]),
          scheduleCatalog,
        );
        expectError(result.errors, { path: "/rules/0/cron", code: "schema" });
      },
    );
  });
});

/** `automationDocumentSchema` rejects what a `schedule` rule can't have. */
import { describe, expect, test } from "bun:test";
import { automationDocumentSchema } from "../../src/automations";

describe("automationDocumentSchema schedule rules", () => {
  const project = (rules: object[]) => ({
    kind: "automation",
    schemaVersion: 1,
    key: "k",
    scope: "project",
    rules,
  });
  const schedule = (
    fields: object,
    target: object = { kind: "step", to: "s" },
  ) => ({
    key: "s",
    event: "schedule",
    cron: "*/15 * * * *",
    ...fields,
    next: { routes: [target] },
  });
  const issues = (input: object) =>
    automationDocumentSchema
      .safeParse(input)
      .error?.issues.map((issue) => issue.path.join("/")) ?? [];

  test("accepts a valid schedule rule", () => {
    expect(
      issues(
        project([
          schedule({ timezone: "UTC", concurrency: { max: 2, waiting: 0 } }),
          schedule({ key: "t", cron: "@hourly" }, { kind: "skip" }),
        ]),
      ),
    ).toEqual([]);
  });

  test.each([
    ["an invalid cron", { cron: "not a cron" }],
    ["a seconds field", { cron: "0 * * * * *" }],
    ["Quartz syntax", { cron: "0 0 ? * MON" }],
  ])("rejects %s", (_name, fields) => {
    expect(issues(project([schedule(fields)]))).toEqual(["rules/0/cron"]);
  });

  test("rejects a bad timezone and concurrency", () => {
    expect(
      issues(
        project([
          schedule({
            timezone: "Nowhere",
            concurrency: { max: 0, waiting: -1 },
          }),
        ]),
      ),
    ).toEqual([
      "rules/0/timezone",
      "rules/0/concurrency/max",
      "rules/0/concurrency/waiting",
    ]);
  });

  test("rejects a schedule rule without cron, and cron on other events", () => {
    expect(
      issues(
        project([
          { key: "s", event: "schedule", next: { routes: [{ kind: "skip" }] } },
        ]),
      ),
    ).toEqual(["rules/0/cron"]);
    expect(
      issues(
        project([
          {
            key: "w",
            event: "workItem.created",
            cron: "@daily",
            next: { routes: [{ kind: "skip" }] },
          },
        ]),
      ),
    ).toEqual(["rules/0"]);
  });

  test("accepts a pipeline target with args on a schedule rule", () => {
    expect(
      issues(
        project([
          schedule(
            {},
            {
              kind: "pipeline",
              to: "p",
              args: { ticket: { value: "X" }, summary: "event.schedule.key" },
            },
          ),
        ]),
      ),
    ).toEqual([]);
  });

  test("rejects on and attach targets on a schedule rule", () => {
    expect(
      issues(
        project([
          {
            ...schedule({}),
            next: {
              match: "all",
              routes: [
                { kind: "step", to: "s", on: "workItem" },
                { kind: "pipeline", to: "p", on: "workItem" },
              ],
              otherwise: { kind: "attach", automation: "a" },
            },
          },
        ]),
      ),
    ).toEqual([
      "rules/0/next/routes/0/on",
      "rules/0/next/routes/1/on",
      "rules/0/next/otherwise/kind",
    ]);
  });

  test("rejects a step or pipeline without on on other events", () => {
    expect(
      issues(
        project([
          {
            key: "w",
            event: "workItem.created",
            next: {
              match: "all",
              routes: [
                { kind: "step", to: "s" },
                { kind: "pipeline", to: "p" },
              ],
            },
          },
        ]),
      ),
    ).toEqual(["rules/0/next/routes/0/on", "rules/0/next/routes/1/on"]);
  });

  test("rejects schedule in a work-item automation", () => {
    expect(issues({ ...project([schedule({})]), scope: "workItem" })).toEqual([
      "rules/0/event",
    ]);
  });

  test("rejects a concurrency key on a schedule rule", () => {
    expect(
      automationDocumentSchema.safeParse(
        project([
          schedule({
            cron: "@daily",
            concurrency: { max: 1, waiting: 0, key: "event.schedule.key" },
          }),
        ]),
      ).success,
    ).toBe(false);
  });
});

/**
 * `automationDocumentSchema` and Slack mention rules: step, pipeline and skip
 * targets, the default concurrency, and no work-item targets or schedule
 * fields.
 */
import { describe, expect, test } from "bun:test";
import { automationDocumentSchema } from "../../src/automations";

describe("automationDocumentSchema Slack mention rules", () => {
  const project = (rules: object[], scope = "project") => ({
    kind: "automation",
    schemaVersion: 1,
    key: "k",
    scope,
    rules,
  });
  const mention = (target: object, fields: object = {}) => ({
    key: "m",
    event: "integrations.slack.mention",
    ...fields,
    next: { routes: [target] },
  });
  const issues = (input: object) =>
    automationDocumentSchema
      .safeParse(input)
      .error?.issues.map((issue) => issue.path.join("/")) ?? [];

  test("accepts step, pipeline and skip targets", () => {
    expect(
      issues(
        project([
          mention({
            kind: "pipeline",
            to: "slack-request",
            args: { request: "event.slack.text" },
          }),
          { ...mention({ kind: "skip" }), key: "n" },
          { ...mention({ kind: "step", to: "s" }), key: "o" },
        ]),
      ),
    ).toEqual([]);
  });

  test("fills in the default concurrency", () => {
    const parsed = automationDocumentSchema.parse(
      project([mention({ kind: "skip" })]),
    );
    expect(parsed.rules[0]).toMatchObject({
      event: "integrations.slack.mention",
      concurrency: { max: 3, waiting: 20 },
    });
  });

  test.each([
    [
      "an attach",
      { kind: "attach", automation: "a" },
      "rules/0/next/routes/0/kind",
    ],
    [
      "a pipeline on a work item",
      { kind: "pipeline", to: "p", on: "workItem" },
      "rules/0/next/routes/0",
    ],
  ])("rejects %s", (_name, target, path) => {
    expect(issues(project([mention(target)]))).toEqual([path]);
  });

  test("rejects schedule fields and a work-item scope", () => {
    expect(
      automationDocumentSchema.safeParse(
        project([mention({ kind: "skip" }, { cron: "@daily" })]),
      ).success,
    ).toBe(false);
    expect(issues(project([mention({ kind: "skip" })], "workItem"))).toEqual([
      "rules/0/event",
    ]);
  });
});

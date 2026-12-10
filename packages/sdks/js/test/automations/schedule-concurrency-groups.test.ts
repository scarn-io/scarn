/**
 * A schedule rule's `concurrency` takes a named group handle besides its
 * own limit: the handle compiles to `concurrencyGroups`, and more than one
 * handle or limit, or a `per` on the limit, is a build error.
 */
import { describe, expect, test } from "bun:test";
import { PipelineBuildError } from "@scarn/sdk/pipelines";
import { defineAutomation, onEvent, skip } from "@scarn/sdk/automations";
import {
  automationDocumentSchema,
  schedulesOf,
} from "@scarn/sdk/contracts/automation-document";
import { defineConcurrencyGroup } from "../../src/definitions/concurrency-groups/define-concurrency-group";
import { reachedConcurrencyGroupHandles } from "../../src/push/collect-concurrency-groups";
import { plan } from "./fixtures/wayfinder";

function buildError(run: () => unknown): string[] {
  try {
    run();
  } catch (error) {
    if (error instanceof PipelineBuildError) {
      return error.issues.map((issue) => `${issue.pointer}: ${issue.message}`);
    }
    throw error;
  }
  throw new Error("expected a build error");
}

describe("schedule concurrency groups", () => {
  test("concurrency takes a named group handle, alone or with a limit", () => {
    const jira = defineConcurrencyGroup({
      key: "jira",
      per: "project",
      max: 1,
      waiting: 0,
    });
    const automation = defineAutomation({
      key: "jira-sync",
      scope: "project",
      rules: [
        onEvent({
          key: "poll",
          event: "schedule",
          cron: "@hourly",
          concurrency: [{ max: 1, waiting: 0 }, jira],
          to: plan,
        }),
        onEvent({
          key: "nightly",
          event: "schedule",
          cron: "@daily",
          concurrency: jira,
          to: plan,
        }),
      ],
    });
    expect(
      automation.document.rules.map((rule) => ({
        ...("concurrency" in rule ? { concurrency: rule.concurrency } : {}),
        ...("concurrencyGroups" in rule
          ? { concurrencyGroups: rule.concurrencyGroups }
          : {}),
      })),
    ).toEqual([
      { concurrency: { max: 1, waiting: 0 }, concurrencyGroups: ["jira"] },
      { concurrencyGroups: ["jira"] },
    ]);
    expect(
      automationDocumentSchema.safeParse(automation.document).success,
    ).toBe(true);
    expect(schedulesOf(automation.document)[1]).toMatchObject({
      concurrency: { max: 1, waiting: 0 },
      concurrencyGroups: ["jira"],
    });
    expect(reachedConcurrencyGroupHandles(automation)).toEqual([jira]);
  });

  test("two handles, two limits or a per on a schedule's limit are build errors", () => {
    const a = defineConcurrencyGroup({ key: "a", max: 1, waiting: 0 });
    const b = defineConcurrencyGroup({ key: "b", max: 1, waiting: 0 });
    const rule = (key: string, concurrency: object) =>
      onEvent({
        key,
        event: "schedule",
        cron: "@daily",
        concurrency: concurrency as never,
        to: skip,
      });
    expect(
      buildError(() =>
        defineAutomation({
          key: "x",
          scope: "project",
          rules: [
            rule("two-handles", [a, b]),
            rule("two-limits", [
              { max: 1, waiting: 0 },
              { max: 2, waiting: 0 },
            ]),
            rule("per", { max: 1, waiting: 0, per: "project" }),
          ],
        }),
      ),
    ).toEqual([
      "/rules/0/concurrency: a schedule rule can join at most 1 named concurrency group",
      "/rules/1/concurrency: concurrency may have at most one inline limit",
      '/rules/2/concurrency: a schedule\'s own concurrency is always per project, so it takes no "per"; use a defineConcurrencyGroup handle to share a limit',
    ]);
  });
});

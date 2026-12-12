import { expect, expectTypeOf, test } from "bun:test";
import type { WebhookEventMap } from "@octokit/webhooks-types";
import { concat, defineAutomation, onEvent, all, equal, skip } from "@scarn/sdk/automations";
import { automationDocumentSchema } from "@scarn/sdk/contracts/automation-document";
import { defineConcurrencyGroup } from "@scarn/sdk/definitions/concurrency-groups";
import { onWorkflowFailed } from "@scarn/sdk/library/github";
import { endsWith, not, startsWith, type Placeholder } from "@scarn/sdk/pipelines";
import { reachedConcurrencyGroupHandles } from "../src/definitions/concurrency-groups/define-concurrency-group";
import { research } from "./automations/fixtures/wayfinder";

test("workflow helper compiles exactly like an ordinary GitHub rule", () => {
  const helper = onWorkflowFailed({ workflow: "test", to: skip });
  const explicit = onEvent({
    key: "workflow-failed",
    event: "integrations.github.workflow_run",
    routes: [{
      when: (r) => all(
        equal(r.event.github.action, "completed"),
        equal(r.event.payload.workflow_run.conclusion, "failure"),
        equal(r.event.payload.workflow_run.name, "test"),
      ),
      to: skip,
    }],
    otherwise: skip,
  });
  const build = (rule: typeof helper) =>
    defineAutomation({ key: "ci", scope: "project", rules: [rule] }).document;
  expect(build(helper)).toEqual(build(explicit));
  expect(build(helper).rules[0]).toMatchObject({
    event: "integrations.github.workflow_run",
    concurrency: { max: 3, waiting: 20 },
  });
  expect(automationDocumentSchema.parse(build(helper))).toEqual(build(helper));
});

test("helper preserves typed payload refs, explicit self-trigger filters and group handles", () => {
  const group = defineConcurrencyGroup({ key: "ci", per: "project", max: 1, waiting: 2 });
  const automation = defineAutomation({
    key: "ci",
    scope: "project",
    rules: [onWorkflowFailed({
      key: "failed-tests",
      workflow: "test",
      concurrency: [group, { max: 2, waiting: 5 }],
      conversation: (r) => concat("gh:branch:", r.event.payload.workflow_run.head_branch),
      when: (r) => all(
        not(startsWith(r.event.payload.workflow_run.head_branch, "scarn/")),
        not(endsWith(r.event.payload.sender.login, "[bot]")),
      ),
      to: (r) => {
        expectTypeOf(r.event.payload).toEqualTypeOf<Placeholder<WebhookEventMap["workflow_run"]>>();
        // @ts-expect-error workflow_run does not carry an issue
        void r.event.payload.issue;
        return research({ question: r.event.payload.workflow_run.head_branch });
      },
    })],
  });
  expect(automation.document.rules[0]).toMatchObject({
    key: "failed-tests",
    concurrency: { max: 2, waiting: 5 },
    concurrencyGroups: ["ci"],
    conversation: { key: { concat: [{ value: "gh:branch:" }, "event.payload.workflow_run.head_branch"] } },
    next: { routes: [{
      kind: "step",
      to: "research",
      args: { question: "event.payload.workflow_run.head_branch" },
      when: { all: [
        { all: [
          { path: "event.github.action", op: "equal", value: "completed" },
          { path: "event.payload.workflow_run.conclusion", op: "equal", value: "failure" },
          { path: "event.payload.workflow_run.name", op: "equal", value: "test" },
        ] },
        { all: [
          { not: { path: "event.payload.workflow_run.head_branch", op: "startsWith", value: "scarn/" } },
          { not: { path: "event.payload.sender.login", op: "endsWith", value: "[bot]" } },
        ] },
      ] },
    }] },
  });
  expect(reachedConcurrencyGroupHandles(automation)).toEqual([group]);
  expect(automationDocumentSchema.parse(automation.document)).toEqual(automation.document);
});

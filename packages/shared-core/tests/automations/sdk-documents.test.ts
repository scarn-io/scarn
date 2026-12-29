/**
 * What `defineAutomation` writes passes `automationDocumentSchema` as-is:
 * the SDK's automation fixtures plus one automation per rule kind (schedule,
 * GitHub, Slack mention), with named groups and keyed concurrency. The SDK
 * can't import the schema, so its own tests check only the compiled JSON.
 */
import { describe, expect, test } from "bun:test";
import {
  concat,
  defineAutomation,
  onEvent,
  skip,
  type AutomationDefinition,
} from "@scarn/sdk/automations";
import { defineConcurrencyGroup } from "@scarn/sdk/concurrency-groups";
import { onWorkflowFailed } from "@scarn/sdk/library/github";
import { equal } from "@scarn/sdk/pipelines";
import { automationDocumentSchema, schedulesOf } from "../../src/automations";
import {
  plan,
  projectDefault,
  research,
  triage,
  wayfinder,
} from "../../../sdks/js/test/automations/fixtures/wayfinder";

const jira = defineConcurrencyGroup({
  key: "jira",
  per: "project",
  max: 1,
  waiting: 0,
});

const schedules = defineAutomation({
  key: "acme",
  scope: "project",
  rules: [
    onEvent({
      key: "poll-acme",
      event: "schedule",
      cron: "*/15 * * * *",
      timezone: "Europe/Stockholm",
      concurrency: [{ max: 1, waiting: 1 }, jira],
      to: (r) => research({ question: r.schedule.key }),
    }),
    onEvent({ key: "nightly", event: "schedule", cron: "@daily", to: triage }),
  ],
});

const github = defineAutomation({
  key: "ci",
  scope: "project",
  rules: [
    onWorkflowFailed({ workflow: "test", to: skip }),
    onEvent({
      key: "issues",
      event: "integrations.github.issues",
      conversation: (r) => concat("issue:", r.event.github.repo.fullName),
      concurrency: { max: 1, waiting: 5, key: "all" },
      to: plan,
    }),
  ],
});

const slack = defineAutomation({
  key: "slack",
  scope: "project",
  rules: [
    onEvent({
      key: "mentions",
      event: "integrations.slack.mention",
      conversation: (r) =>
        concat("slack:", r.event.slack.channelId, ":", r.event.slack.threadTs),
      routes: [
        {
          when: (r) => equal(r.event.slack.channelId, "C1"),
          to: (r) => research({ question: r.event.slack.text }),
        },
      ],
      otherwise: skip,
    }),
  ],
});

const automations: AutomationDefinition[] = [
  wayfinder,
  projectDefault,
  schedules,
  github,
  slack,
];

describe("SDK-built automation documents", () => {
  test.each(automations.map((automation) => [automation.key, automation]))(
    "%s passes automationDocumentSchema unchanged",
    (_key, automation) => {
      const parsed = automationDocumentSchema.safeParse(automation.document);
      expect(parsed.error?.issues ?? []).toEqual([]);
    },
  );

  test("schedule settings fill in the timezone and the default limit", () => {
    expect(
      schedulesOf(automationDocumentSchema.parse(schedules.document)),
    ).toEqual([
      {
        key: "poll-acme",
        cron: "*/15 * * * *",
        timezone: "Europe/Stockholm",
        concurrency: { max: 1, waiting: 1 },
        concurrencyGroups: ["jira"],
      },
      {
        key: "nightly",
        cron: "@daily",
        timezone: "UTC",
        concurrency: { max: 1, waiting: 0 },
        concurrencyGroups: [],
      },
    ]);
  });

  test("Slack mention rules have no schedules", () => {
    expect(schedulesOf(automationDocumentSchema.parse(slack.document))).toEqual(
      [],
    );
  });
});

import { describe, expect } from "bun:test";
import { automationDocumentSchema } from "@scarn/shared-core/automations";
import {
  CURRENT_AUTOMATION_DOCUMENT_SCHEMA_VERSION,
  readStoredAutomationDocument,
  type StoredAutomationVersionColumns,
} from "@/pipeline-definitions/automation/contracts/automation-document-stored";
import { automationVersionFromRow } from "@/pipeline-definitions/automation/infra/drizzle-automation-repo";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { concurrentTest } from "tests/utils";
import v1Fixture from "../fixtures/v1.json";
import v1WithoutRuleKeysFixture from "../fixtures/v1-without-rule-keys.json";
import v1ScheduleConcurrencyGroupsFixture from "../fixtures/v1-schedule-concurrency-groups.json";
import v1SchedulePipelineFixture from "../fixtures/v1-schedule-pipeline.json";
import v1SlackMentionFixture from "../fixtures/v1-slack-mention.json";
import v1GitHubFixture from "../fixtures/v1-github.json";
import v1GitHubConcurrencyKeyFixture from "../fixtures/v1-github-concurrency-key.json";

const canonicalSlackDocument = {
  ...v1SlackMentionFixture.document,
  rules: v1SlackMentionFixture.document.rules.map((rule) => ({
    ...rule,
    event: "integrations.slack.mention",
  })),
};

const versionRow = (
  schemaVersion: number,
  { document }: StoredAutomationVersionColumns,
) => ({
  id: createUuidV7(),
  automationId: createUuidV7(),
  version: 1,
  document,
  schemaVersion,
  contentHash: "hash",
  publishedAt: new Date("2026-11-01T00:00:00.000Z"),
  status: "active" as const,
  builderSessionId: null,
  savedByTaskRunId: null,
  baseVersion: null,
  origin: "push",
  createdByUserId: null,
  gitCommit: null,
  gitBranch: null,
});

describe("automation document stored read", () => {
  concurrentTest("normalizes historical GitHub match all to first", () => {
    const read = readStoredAutomationDocument(1, {
      document: {
        ...v1GitHubFixture.document,
        rules: v1GitHubFixture.document.rules.map((rule) => ({
          ...rule,
          next: { ...rule.next, match: "all" },
        })),
      },
    });
    if (!read.success) throw new Error(read.reason);
    expect(read.value.rules[0]?.next.match).toBe("first");
    expect(automationDocumentSchema.safeParse(read.value).success).toBe(true);
  });
  concurrentTest("round trips the GitHub golden fixture and row mapper", () => {
    const read = readStoredAutomationDocument(1, v1GitHubFixture);
    if (!read.success) throw new Error(read.reason);
    expect<object>(read.value).toEqual(v1GitHubFixture.document);
    expect<object>(automationDocumentSchema.parse(read.value)).toEqual(
      v1GitHubFixture.document,
    );
    expect<object>(
      automationVersionFromRow(versionRow(1, v1GitHubFixture)).document,
    ).toEqual(v1GitHubFixture.document);
  });

  concurrentTest("round trips an integration rule's concurrency key", () => {
    const read = readStoredAutomationDocument(1, v1GitHubConcurrencyKeyFixture);
    if (!read.success) throw new Error(read.reason);
    expect<object>(read.value).toEqual(v1GitHubConcurrencyKeyFixture.document);
    expect<object>(automationDocumentSchema.parse(read.value)).toEqual(
      v1GitHubConcurrencyKeyFixture.document,
    );
  });

  concurrentTest(
    "reads canonical Slack input without changing canonical output",
    () => {
      const read = readStoredAutomationDocument(1, {
        document: {
          ...v1SlackMentionFixture.document,
          rules: v1SlackMentionFixture.document.rules.map((rule) => ({
            ...rule,
            event: "integrations.slack.mention",
          })),
        },
      });
      if (!read.success) throw new Error(read.reason);
      expect<object>(read.value).toEqual(canonicalSlackDocument);
    },
  );

  concurrentTest(
    "keeps GitHub stored reading structural and defaults concurrency",
    () => {
      for (const event of [
        "issues",
        "issue_comment",
        "pull_request",
        "workflow_run",
        "check_suite",
        "check_run",
      ]) {
        const read = readStoredAutomationDocument(1, {
          document: {
            ...v1GitHubFixture.document,
            rules: [
              {
                event: `integrations.github.${event}`,
                conversation: { key: { value: "" } },
                next: { routes: [] },
              },
            ],
          },
        });
        if (!read.success) throw new Error(read.reason);
        expect(read.value.rules[0]).toMatchObject({
          key: "rule-1",
          concurrency: { max: 3, waiting: 20 },
          conversation: { key: { value: "" } },
        });
      }
    },
  );

  concurrentTest("reads the v1 fixture as stored", () => {
    const read = readStoredAutomationDocument(
      v1Fixture.schemaVersion,
      v1Fixture,
    );
    if (!read.success) throw new Error(read.reason);
    expect<object>(read.value).toEqual(v1Fixture.document);
  });

  concurrentTest("the v1 fixture still passes the publish schema", () => {
    expect(automationDocumentSchema.safeParse(v1Fixture.document).success).toBe(
      true,
    );
  });

  concurrentTest("reads the v1 fixture through the row mapper", () => {
    const version = automationVersionFromRow(
      versionRow(v1Fixture.schemaVersion, v1Fixture),
    );
    expect<object>(version.document).toEqual(v1Fixture.document);
  });

  concurrentTest(
    "reads a schedule rule's concurrencyGroups, as stored and through the row mapper",
    () => {
      const read = readStoredAutomationDocument(
        v1ScheduleConcurrencyGroupsFixture.schemaVersion,
        v1ScheduleConcurrencyGroupsFixture,
      );
      if (!read.success) throw new Error(read.reason);
      expect<object>(read.value).toEqual(
        v1ScheduleConcurrencyGroupsFixture.document,
      );
      expect(
        automationDocumentSchema.safeParse(
          v1ScheduleConcurrencyGroupsFixture.document,
        ).success,
      ).toBe(true);
      const version = automationVersionFromRow(
        versionRow(
          v1ScheduleConcurrencyGroupsFixture.schemaVersion,
          v1ScheduleConcurrencyGroupsFixture,
        ),
      );
      expect<object>(version.document).toEqual(
        v1ScheduleConcurrencyGroupsFixture.document,
      );
    },
  );

  concurrentTest(
    "reads pipeline targets with args, with and without on",
    () => {
      const read = readStoredAutomationDocument(
        v1SchedulePipelineFixture.schemaVersion,
        v1SchedulePipelineFixture,
      );
      if (!read.success) throw new Error(read.reason);
      expect<object>(read.value).toEqual(v1SchedulePipelineFixture.document);
      expect(
        automationDocumentSchema.safeParse(v1SchedulePipelineFixture.document)
          .success,
      ).toBe(true);
      const version = automationVersionFromRow(
        versionRow(
          v1SchedulePipelineFixture.schemaVersion,
          v1SchedulePipelineFixture,
        ),
      );
      expect<object>(version.document).toEqual(
        v1SchedulePipelineFixture.document,
      );
    },
  );

  concurrentTest("defaults a slack.mention rule's concurrency", () => {
    const rules = v1SlackMentionFixture.document.rules.map((rule) => ({
      ...rule,
      concurrency: undefined,
    }));
    const read = readStoredAutomationDocument(1, {
      document: { ...v1SlackMentionFixture.document, rules },
    });
    if (!read.success) throw new Error(read.reason);
    expect(read.value.rules[0]).toMatchObject({
      event: "integrations.slack.mention",
      concurrency: { max: 3, waiting: 20 },
    });
  });

  concurrentTest.each([
    ["event.mention.text"],
    ["event.thread.key"],
  ])("rejects a slack.mention rule that reads %s", (ref) => {
    const [rule] = v1SlackMentionFixture.document.rules;
    const read = readStoredAutomationDocument(1, {
      document: {
        ...v1SlackMentionFixture.document,
        rules: [
          {
            ...rule,
            next: {
              routes: [{ kind: "pipeline", to: "p", args: { request: ref } }],
            },
          },
        ],
      },
    });
    expect(read.success).toBe(false);
    if (read.success) return;
    expect(read.reason).toContain(ref);
    expect(read.reason).toContain("event.slack");
  });

  concurrentTest(
    "reads a stored slack.mention rule as integrations.slack.mention, as stored and through the row mapper",
    () => {
      const read = readStoredAutomationDocument(
        v1SlackMentionFixture.schemaVersion,
        v1SlackMentionFixture,
      );
      if (!read.success) throw new Error(read.reason);
      expect<object>(read.value).toEqual(canonicalSlackDocument);
      expect(
        automationDocumentSchema.safeParse(v1SlackMentionFixture.document)
          .success,
      ).toBe(false);
      expect(automationDocumentSchema.safeParse(read.value).success).toBe(
        true,
      );
      const version = automationVersionFromRow(
        versionRow(v1SlackMentionFixture.schemaVersion, v1SlackMentionFixture),
      );
      expect<object>(version.document).toEqual(canonicalSlackDocument);
    },
  );

  concurrentTest("gives rules published without keys rule-<n> keys", () => {
    const read = readStoredAutomationDocument(
      v1WithoutRuleKeysFixture.schemaVersion,
      v1WithoutRuleKeysFixture,
    );
    if (!read.success) throw new Error(read.reason);
    expect(read.value.rules.map((rule) => rule.key)).toEqual([
      "rule-1",
      "rule-2",
      "rule-3",
    ]);
    expect<object>(read.value).toEqual({
      ...v1WithoutRuleKeysFixture.document,
      rules: v1WithoutRuleKeysFixture.document.rules.map((rule, index) => ({
        ...rule,
        key: `rule-${String(index + 1)}`,
      })),
    });
  });

  concurrentTest("keeps the keys of rules that have them", () => {
    const [first, second] = v1WithoutRuleKeysFixture.document.rules;
    const read = readStoredAutomationDocument(1, {
      document: {
        ...v1WithoutRuleKeysFixture.document,
        rules: [first, { ...second, key: "route-ready-children" }],
      },
    });
    if (!read.success) throw new Error(read.reason);
    expect(read.value.rules.map((rule) => rule.key)).toEqual([
      "rule-1",
      "route-ready-children",
    ]);
  });

  concurrentTest(
    "does not reapply publish rules (bad rule key, scope mismatch, bad cron)",
    () => {
      const read = readStoredAutomationDocument(1, {
        document: {
          kind: "automation",
          schemaVersion: 1,
          key: "loose",
          scope: "workItem",
          rules: [
            {
              key: "has spaces",
              event: "workItem.created",
              next: { routes: [{ kind: "step", to: "plan", on: "workItem" }] },
            },
            {
              key: "has spaces",
              event: "schedule",
              cron: "not a cron",
              timezone: "Mars/Olympus",
              next: { routes: [{ kind: "step", to: "plan" }] },
            },
          ],
        },
      });
      expect(read.success).toBe(true);
    },
  );

  concurrentTest("strips keys that are no longer part of the shape", () => {
    const read = readStoredAutomationDocument(1, {
      document: { ...v1Fixture.document, retired: true },
    });
    if (!read.success) throw new Error(read.reason);
    expect(read.value).not.toHaveProperty("retired");
  });

  concurrentTest("rejects an unknown schema version", () => {
    const read = readStoredAutomationDocument(
      CURRENT_AUTOMATION_DOCUMENT_SCHEMA_VERSION + 1,
      v1Fixture,
    );
    expect(read.success).toBe(false);
  });

  concurrentTest("rejects a structurally broken document", () => {
    const read = readStoredAutomationDocument(1, {
      document: {
        kind: "automation",
        schemaVersion: 1,
        key: "broken",
        scope: "workItem",
        rules: [{ event: "self.attached" }],
      },
    });
    expect(read.success).toBe(false);
  });

  concurrentTest("the row mapper fails on an unreadable document", () => {
    expect(() =>
      automationVersionFromRow(
        versionRow(1, { document: { kind: "pipeline" } }),
      ),
    ).toThrow(/unreadable/);
  });
});

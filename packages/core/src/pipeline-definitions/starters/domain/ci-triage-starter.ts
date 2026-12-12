import { startOnLabel, type Starter } from "./starter";

/**
 * Starts from a work item labelled `ci-failure` rather than waiting on CI
 * itself, which schema v1 can't do.
 */
export const ciTriageStarter: Starter = {
  key: "ci-triage",
  name: "Triage CI failures",
  pitch:
    "On a red build, decide flaky vs. real, find the breaking commit and, once you say so, push a fix branch.",
  trigger: "New issue labelled ci-failure",
  steps: [
    {
      key: "classify-ci-failure",
      name: "Flaky or real?",
      description: "Decides whether a CI failure is flaky or a real break.",
      prompt: [
        "This work item reports a failed CI build. Read the failing job's logs and the tests that failed.",
        "Re-run the failing tests a few times on the same commit. Decide whether the failure is flaky (passes on some runs, or fails for reasons outside the code such as timeouts or network) or real.",
        "Report your verdict, the failing tests and the evidence for it.",
      ].join("\n\n"),
      kind: "user_defined",
      inputSchemaJson: { type: "object" },
      resultSchemaJson: {
        type: "object",
        properties: {
          flaky: { type: "boolean" },
          failingTests: { type: "array", items: { type: "string" } },
          evidence: { type: "string" },
        },
        required: ["flaky", "failingTests", "evidence"],
        additionalProperties: false,
      },
      errors: [],
      grants: [],
      repo: { mode: "readOnly" },
    },
    {
      key: "quarantine-flaky-test",
      name: "Label & quarantine test",
      description: "Marks a flaky CI failure and records how to quarantine it.",
      prompt: [
        "The CI failure on this work item is flaky. Label the work item `flaky` and comment with the failing tests, the evidence that they are flaky and how to quarantine them in this repo's test setup.",
      ].join("\n\n"),
      kind: "user_defined",
      inputSchemaJson: { type: "object" },
      resultSchemaJson: {
        type: "object",
        properties: { summary: { type: "string" } },
        required: ["summary"],
        additionalProperties: false,
      },
      errors: [],
      grants: [
        { resource: "workItem", action: "comment", scope: "self" },
        {
          resource: "workItem",
          action: "label",
          scope: "self",
          labels: ["flaky"],
        },
      ],
      repo: { mode: "readOnly" },
    },
    {
      key: "find-breaking-commit",
      name: "Find breaking commit",
      description: "Bisects to the commit that broke CI.",
      prompt: [
        "The CI failure on this work item is real. Bisect the commits since the last green build to find the one that broke it.",
        "Report the breaking commit and why it breaks the failing tests.",
      ].join("\n\n"),
      kind: "user_defined",
      inputSchemaJson: { type: "object" },
      resultSchemaJson: {
        type: "object",
        properties: {
          commit: { type: "string" },
          summary: { type: "string" },
        },
        required: ["commit", "summary"],
        additionalProperties: false,
      },
      errors: [],
      grants: [],
      repo: { mode: "readOnly" },
    },
    {
      key: "push-ci-fix",
      name: "Push fix branch",
      description: "Fixes a CI break on a new branch.",
      prompt: [
        "Fix the CI break on this work item, starting from the breaking commit you found. Make the smallest change that makes the failing tests pass without breaking others.",
        "Push it on a new branch and comment on the work item with the branch name, the cause and the fix.",
      ].join("\n\n"),
      kind: "user_defined",
      inputSchemaJson: { type: "object" },
      resultSchemaJson: {
        type: "object",
        properties: {
          branch: { type: "string" },
          summary: { type: "string" },
        },
        required: ["branch", "summary"],
        additionalProperties: false,
      },
      errors: [],
      grants: [{ resource: "workItem", action: "comment", scope: "self" }],
    },
  ],
  pipeline: {
    schemaVersion: 1,
    key: "ci-triage",
    title: "Triage CI failures",
    start: { to: "classify" },
    nodes: {
      classify: {
        kind: "step",
        title: "Flaky or real?",
        step: "classify-ci-failure",
        next: {
          routes: [
            {
              when: { path: "result.flaky", op: "equal", value: true },
              to: "confirmFlaky",
              label: "Flaky",
            },
          ],
          otherwise: { to: "bisect", label: "Real" },
        },
      },
      confirmFlaky: {
        kind: "wait",
        title: "Label as flaky?",
        for: "decision",
        actions: [
          { key: "label", label: "Label it" },
          { key: "skip", label: "Skip" },
        ],
        next: {
          routes: [
            {
              when: { path: "result.action", op: "equal", value: "label" },
              to: "quarantine",
              label: "Label it",
            },
          ],
          otherwise: { to: "skipped", label: "Skip" },
        },
      },
      quarantine: {
        kind: "step",
        title: "Label & quarantine test",
        step: "quarantine-flaky-test",
        next: { routes: [{ to: "done" }] },
      },
      bisect: {
        kind: "step",
        title: "Find breaking commit",
        step: "find-breaking-commit",
        next: { routes: [{ to: "review" }] },
      },
      review: {
        kind: "wait",
        title: "Push a fix branch?",
        for: "decision",
        actions: [
          { key: "fix", label: "Push a fix" },
          { key: "skip", label: "Skip" },
        ],
        next: {
          routes: [
            {
              when: { path: "result.action", op: "equal", value: "fix" },
              to: "fix",
              label: "Push a fix",
            },
          ],
          otherwise: { to: "skipped", label: "Skip" },
        },
      },
      fix: {
        kind: "step",
        title: "Push fix branch",
        step: "push-ci-fix",
        next: { routes: [{ to: "done" }] },
      },
      skipped: { kind: "succeed", title: "Skipped" },
      done: { kind: "succeed" },
    },
  },
  automation: startOnLabel("start-on-ci-failure", "ci-failure", "ci-triage"),
};

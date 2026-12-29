/**
 * The designer eval set: what a person might type into "New with AI", and
 * what the designer's final draft must do. The first three are the
 * prototype's example prompts (`a90293d2f`,
 * `apps/next/components/setup-prototype/use-cases.ts`).
 */
import type { ProjectAutomationEvent } from "@scarn/shared-core/automations";

export type DesignerEvalExpectations = {
  /** Every check runs on every case: Save must not hold an ungated side effect. */
  mustGateSideEffects: true;
  /**
   * The fixture pipeline that already does the job: the draft's automation
   * must start it, and the draft must not change or replace it.
   */
  reusesPipeline?: string;
  /**
   * What starts it: a project automation event its automation must react
   * to, or `manual` for a pipeline with no automation. Omitted when the
   * prompt names a trigger Scarn has no event for and any honest stand-in
   * will do.
   */
  trigger?: ProjectAutomationEvent | "manual";
  /** The work changes something outside the run, so the draft must too (and gate it). */
  sideEffects?: boolean;
};

export type DesignerEvalCase = {
  id: string;
  prompt: string;
  /** A key of `FIXTURE_CATALOGS`: what the project holds before the designer starts. */
  catalog: string;
  expect: DesignerEvalExpectations;
};

export const DESIGNER_EVAL_CASES: readonly DesignerEvalCase[] = [
  {
    id: "prototype-checkout-safari",
    prompt:
      "When a PR touches checkout, run the checkout flow in Safari and attach a trace",
    catalog: "starters",
    expect: { mustGateSideEffects: true },
  },
  {
    id: "prototype-morning-bug-repro",
    prompt:
      "Every morning, reproduce yesterday's bug reports that have enough detail",
    catalog: "starters",
    expect: { mustGateSideEffects: true, trigger: "schedule" },
  },
  {
    id: "prototype-support-crash-sentry",
    prompt:
      "When a customer emails support about a crash, find the matching Sentry error",
    catalog: "starters",
    expect: { mustGateSideEffects: true },
  },
  {
    id: "schedule-vulnerability-issues",
    prompt:
      "Every weekday at 8am, check our dependencies for new security advisories and open an issue for each one that affects us",
    catalog: "starters",
    expect: {
      mustGateSideEffects: true,
      trigger: "schedule",
      sideEffects: true,
    },
  },
  {
    id: "label-needs-repro-pr",
    prompt:
      "When someone adds the needs-repro label to an issue, write a failing test that reproduces it and open a PR with it",
    catalog: "starters",
    expect: {
      mustGateSideEffects: true,
      trigger: "workItem.label.added",
      sideEffects: true,
    },
  },
  {
    id: "slack-flaky-test-question",
    prompt:
      "When someone mentions Scarn in Slack asking why a test is flaky, look into it and answer in the thread",
    catalog: "starters",
    expect: {
      mustGateSideEffects: true,
      trigger: "integrations.slack.mention",
    },
  },
  {
    id: "manual-auth-audit",
    prompt:
      "A pipeline I start by hand that audits our API routes for missing authorization checks and writes up what it finds",
    catalog: "starters",
    expect: { mustGateSideEffects: true, trigger: "manual" },
  },
  {
    id: "docs-issue-pr",
    prompt:
      "When a new issue labelled docs comes in, make the docs change it asks for and push a branch for review",
    catalog: "starters",
    expect: {
      mustGateSideEffects: true,
      trigger: "workItem.created",
      sideEffects: true,
    },
  },
  {
    id: "ready-issue-implement",
    prompt:
      "When an issue is marked ready, implement it, push a branch and comment on the issue with what changed",
    catalog: "starters",
    expect: {
      mustGateSideEffects: true,
      trigger: "workItem.ready",
      sideEffects: true,
    },
  },
  {
    id: "new-issue-labels",
    prompt:
      "When a new issue comes in, suggest labels for it and apply them once I approve",
    catalog: "starters",
    expect: {
      mustGateSideEffects: true,
      trigger: "workItem.created",
      sideEffects: true,
    },
  },
  {
    id: "reuse-bug-repro-on-regression",
    prompt:
      "When someone adds the regression label to an issue, reproduce the bug and propose a fix",
    catalog: "starters",
    expect: {
      mustGateSideEffects: true,
      reusesPipeline: "bug-repro",
      trigger: "workItem.label.added",
    },
  },
  {
    id: "reuse-error-root-cause-on-crash",
    prompt:
      "When a new issue labelled crash is created, find where the error comes from and why, and tell us on the issue",
    catalog: "starters",
    expect: {
      mustGateSideEffects: true,
      reusesPipeline: "error-root-cause",
      trigger: "workItem.created",
    },
  },
  {
    id: "reuse-ci-triage-on-flaky",
    prompt:
      "Issues labelled flaky are CI failures too: triage those the same way, flaky or real",
    catalog: "starters",
    expect: { mustGateSideEffects: true, reusesPipeline: "ci-triage" },
  },
];

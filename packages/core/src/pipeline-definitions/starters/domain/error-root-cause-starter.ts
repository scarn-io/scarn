import { startOnLabel, type Starter } from "./starter";

export const errorRootCauseStarter: Starter = {
  key: "error-root-cause",
  name: "Root-cause production errors",
  pitch:
    "When Sentry sees a new error, trace it to the code, reproduce it and explain why.",
  trigger: "New issue labelled sentry",
  steps: [
    {
      key: "trace-error",
      name: "Trace error to code",
      description:
        "Finds the code behind a production error and checks whether it is already known.",
      prompt: [
        "This work item reports a production error. Read its stack trace, breadcrumbs and any linked error-tracker event.",
        "Find the code the error comes from. Then search the project's open work items for one that already tracks the same error.",
        "Report whether the error is new, the file and line it comes from, and the work item that already tracks it if there is one.",
      ].join("\n\n"),
      kind: "user_defined",
      inputSchemaJson: { type: "object" },
      resultSchemaJson: {
        type: "object",
        properties: {
          isNew: { type: "boolean" },
          location: { type: "string" },
          existingWorkItem: { type: ["string", "null"] },
        },
        required: ["isNew", "location", "existingWorkItem"],
        additionalProperties: false,
      },
      errors: [],
      grants: [{ resource: "workItem", action: "read", scope: "project" }],
      repo: { mode: "readOnly" },
    },
    {
      key: "reproduce-error",
      name: "Reproduce locally",
      description: "Reproduces a production error locally.",
      prompt: [
        "Reproduce the production error on this work item locally, starting from the code you traced it to.",
        "Recreate the state and inputs that lead to it. Report whether you reproduced it and how.",
      ].join("\n\n"),
      kind: "user_defined",
      inputSchemaJson: { type: "object" },
      resultSchemaJson: {
        type: "object",
        properties: {
          reproduced: { type: "boolean" },
          summary: { type: "string" },
        },
        required: ["reproduced", "summary"],
        additionalProperties: false,
      },
      errors: [],
      grants: [],
      repo: { mode: "readOnly" },
    },
    {
      key: "write-error-failing-test",
      name: "Write a failing test",
      description: "Writes a test that fails with the production error.",
      prompt: [
        "Write an automated test that triggers the production error on this work item, following the repo's existing test conventions.",
        "Run it to confirm it fails with that error. Upload the test file as an artifact.",
      ].join("\n\n"),
      kind: "user_defined",
      inputSchemaJson: { type: "object" },
      resultSchemaJson: {
        type: "object",
        properties: {
          testFile: { type: "string" },
          summary: { type: "string" },
        },
        required: ["testFile", "summary"],
        additionalProperties: false,
      },
      errors: [],
      grants: [],
      repo: { mode: "readOnly" },
    },
    {
      key: "report-root-cause",
      name: "Root-cause report",
      description: "Explains why a production error happens.",
      prompt: [
        "Write a root-cause report for the production error on this work item: what fails, why, since when (the commit that introduced it, if you can find it) and how to fix it.",
        "Say plainly if you couldn't reproduce it and what you'd need to. Upload the report as root-cause.md and comment on the work item with its summary.",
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
      grants: [{ resource: "workItem", action: "comment", scope: "self" }],
      repo: { mode: "readOnly" },
    },
  ],
  pipeline: {
    schemaVersion: 1,
    key: "error-root-cause",
    title: "Root-cause production errors",
    start: { to: "trace" },
    nodes: {
      trace: {
        kind: "step",
        title: "Trace error to code",
        step: "trace-error",
        next: {
          routes: [
            {
              when: { path: "result.isNew", op: "equal", value: true },
              to: "reproduce",
              label: "New error",
            },
          ],
          otherwise: { to: "known", label: "Already known" },
        },
      },
      known: { kind: "succeed", title: "Link to existing issue" },
      reproduce: {
        kind: "step",
        title: "Reproduce locally",
        step: "reproduce-error",
        next: {
          routes: [
            {
              when: { path: "result.reproduced", op: "equal", value: true },
              to: "test",
              label: "Reproduced",
            },
          ],
          otherwise: { to: "review", label: "Couldn't" },
        },
      },
      test: {
        kind: "step",
        title: "Write a failing test",
        step: "write-error-failing-test",
        next: { routes: [{ to: "review" }] },
      },
      review: {
        kind: "wait",
        title: "Post the report?",
        for: "decision",
        actions: [
          { key: "post", label: "Post it" },
          { key: "skip", label: "Skip" },
        ],
        next: {
          routes: [
            {
              when: { path: "result.action", op: "equal", value: "post" },
              to: "report",
              label: "Post it",
            },
          ],
          otherwise: { to: "skipped", label: "Skip" },
        },
      },
      report: {
        kind: "step",
        title: "Root-cause report",
        step: "report-root-cause",
        next: { routes: [{ to: "done" }] },
      },
      skipped: { kind: "succeed", title: "Not posted" },
      done: { kind: "succeed" },
    },
  },
  automation: startOnLabel("start-on-sentry", "sentry", "error-root-cause"),
};

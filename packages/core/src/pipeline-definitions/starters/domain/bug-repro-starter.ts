import { startOnLabel, type Starter } from "./starter";

export const bugReproStarter: Starter = {
  key: "bug-repro",
  name: "Reproduce incoming bugs",
  pitch:
    "Every new bug gets checked, reproduced in your app and handed back with a trace and a failing test.",
  trigger: "New issue labelled bug",
  steps: [
    {
      key: "evaluate-bug-report",
      name: "Check report quality",
      description:
        "Scores how reproducible a bug report is and lists what's missing.",
      prompt: [
        "Read the bug report on this work item and its comments.",
        "Score from 0 to 10 how well someone could reproduce it from the report alone: steps, expected and actual behaviour, environment (browser, OS, version), and any error messages or screenshots.",
        "List the questions you would ask the reporter to fill the gaps, most important first. Leave the list empty when nothing is missing.",
      ].join("\n\n"),
      kind: "user_defined",
      inputSchemaJson: { type: "object" },
      resultSchemaJson: {
        type: "object",
        properties: {
          score: { type: "integer", minimum: 0, maximum: 10 },
          missingDetails: { type: "array", items: { type: "string" } },
        },
        required: ["score", "missingDetails"],
        additionalProperties: false,
      },
      errors: [],
      grants: [],
      repo: { mode: "readOnly" },
    },
    {
      key: "reproduce-bug",
      name: "Investigate & reproduce",
      description: "Reproduces the reported bug in the running app.",
      prompt: [
        "Reproduce the bug reported on this work item in the app.",
        "Start the app, follow the report's steps and record what happens. Capture a browser trace and screenshots of the failure where you can, and upload them as artifacts.",
        "Then look for the cause in the code. Report whether you reproduced it, the exact steps that do, and where in the code it goes wrong.",
      ].join("\n\n"),
      kind: "user_defined",
      inputSchemaJson: { type: "object" },
      resultSchemaJson: {
        type: "object",
        properties: {
          reproduced: { type: "boolean" },
          steps: { type: "array", items: { type: "string" } },
          summary: { type: "string" },
        },
        required: ["reproduced", "steps", "summary"],
        additionalProperties: false,
      },
      errors: [],
      grants: [],
      repo: { mode: "readOnly" },
    },
    {
      key: "write-bug-failing-test",
      name: "Write a failing test",
      description: "Writes a test that fails because of the bug.",
      prompt: [
        "Write an automated test that reproduces the bug on this work item and fails because of it, following the repo's existing test conventions.",
        "Run it to confirm it fails for the reported reason, not for an unrelated one. Upload the test file as an artifact.",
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
      key: "propose-bug-fix",
      name: "Propose a fix",
      description: "Proposes a fix and posts the evidence on the work item.",
      prompt: [
        "Propose the smallest fix that makes the failing test for this work item's bug pass without breaking other tests.",
        "Comment on the work item with what was reproduced, the root cause, the failing test and the proposed fix as a diff. Upload the diff as an artifact.",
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
    key: "bug-repro",
    title: "Reproduce incoming bugs",
    start: { to: "quality" },
    nodes: {
      quality: {
        kind: "step",
        title: "Check report quality",
        step: "evaluate-bug-report",
        maxRuns: 3,
        next: {
          routes: [
            {
              when: {
                path: "result.score",
                op: "greaterThanInclusive",
                value: 6,
              },
              to: "reproduce",
              label: "Enough detail",
            },
          ],
          otherwise: {
            to: "reply",
            label: "Too thin",
            args: { questions: "result.missingDetails" },
          },
        },
      },
      reply: {
        kind: "wait",
        title: "Ask the reporter",
        for: "reply",
        next: { routes: [{ to: "quality" }] },
      },
      reproduce: {
        kind: "step",
        title: "Investigate & reproduce",
        step: "reproduce-bug",
        next: {
          routes: [
            {
              when: { path: "result.reproduced", op: "equal", value: true },
              to: "test",
              label: "Reproduced",
            },
          ],
          otherwise: { to: "notReproduced", label: "Couldn't" },
        },
      },
      test: {
        kind: "step",
        title: "Write a failing test",
        step: "write-bug-failing-test",
        next: { routes: [{ to: "review" }] },
      },
      review: {
        kind: "wait",
        title: "Post the fix proposal?",
        for: "decision",
        actions: [
          { key: "post", label: "Post it" },
          { key: "skip", label: "Skip" },
        ],
        next: {
          routes: [
            {
              when: { path: "result.action", op: "equal", value: "post" },
              to: "fix",
              label: "Post it",
            },
          ],
          otherwise: { to: "skipped", label: "Skip" },
        },
      },
      fix: {
        kind: "step",
        title: "Propose a fix",
        step: "propose-bug-fix",
        next: { routes: [{ to: "done" }] },
      },
      notReproduced: { kind: "succeed", title: "Couldn't reproduce" },
      skipped: { kind: "succeed", title: "Not posted" },
      done: { kind: "succeed", title: "Evidence on the issue" },
    },
  },
  automation: startOnLabel("start-on-bugs", "bug", "bug-repro"),
};

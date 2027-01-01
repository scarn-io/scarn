import { defineConcurrencyGroup } from "@scarn/sdk/concurrency-groups";
import { defineConnector, Mcp } from "@scarn/sdk/connectors";
import {
  Artifact,
  defineCodeStep,
  defineStep,
  Features,
  Notify,
  Repo,
  Runtime,
  z,
} from "@scarn/sdk/steps";
import {
  all,
  decision,
  definePipeline,
  equal,
  fail,
  lessThan,
  succeed,
} from "@scarn/sdk/pipelines";

// Bug repro, for any kind of bug. Runs on a work item.
//
//   reproduce-bug ──(sure, or nothing to confirm)──▶ draft-bug-comment ──▶ done
//       │  └──(reproduced, confidence < 0.8)──▶ review-reproduction (human) ──(approve)──▲
//       │                                           └──(reject)──▶ reproduction-rejected
//       └──(blocked)──▶ blocked
//
// The comment on the issue is a short draft that a person approves. It links to
// a public report with the recording, the script and the failing test. Nothing
// here fixes the bug or pushes code.
//
// How to reproduce, and the tools for it, come from bug-repro/, which is meant
// to work in any repo. What is particular to this one is in
// .bug-repro/guide.md and .devcontainer/bug-repro/.

// The pipeline's files aren't on `main` yet.
const REPO = Repo.readOnly({ baseBranch: "feat/bug-repro" });

const REPRO_RUNTIME = Runtime.devcontainer({
  config: ".devcontainer/bug-repro/devcontainer.json",
});

// These containers share their volumes, so only one may run.
export const reproContainer = defineConcurrencyGroup({
  key: "bug-repro-container",
  per: "project",
  max: 1,
  waiting: 20,
});

const playwright = defineConnector({
  id: "bug-repro-playwright",
  label: "Playwright",
  description: "Drive a headless browser in the bug-repro container.",
  backend: Mcp.local(
    [
      "playwright-mcp",
      "--headless",
      "--no-sandbox",
      "--isolated",
      "--executable-path",
      "/usr/local/bin/bug-repro-chromium",
      "--output-dir",
      "/tmp/playwright-mcp",
    ],
    { timeout: { execution: 120_000 } },
  ),
  healthChecks: {
    navigate: {
      tool: "browser_navigate",
      args: { url: "about:blank" },
      timeoutSeconds: 60,
    },
  },
});

const reproduction = z.object({
  status: z.enum([
    "reproduced",
    "not-reproduced",
    "already-fixed",
    "cannot-test",
    "needs-details",
    "blocked",
  ]),
  confidence: z.number().min(0).max(1),
  title: z.string(),
  tested: z.string().describe("`tested` from result.json"),
  summary: z.string(),
  cause: z
    .string()
    .nullable()
    .describe("The cause in one or two sentences, with file and line, or null"),
  workaround: z.string().nullable(),
  related: z.array(z.string()),
  questions: z.array(z.string()).describe("`missingDetails` from result.json"),
  hasTest: z.boolean().describe("True if the report has a failing test"),
});

export const reproduceBug = defineStep({
  key: "reproduce-bug",
  name: "Reproduce Bug",
  description:
    "Reproduce the reported bug, write a failing test and build a public report.",
  status: "active",
  environment: { runtime: REPRO_RUNTIME },
  repo: REPO,
  concurrency: reproContainer,
  connectors: { playwright },
  healthChecks: [
    { kind: "cli", command: ["bug-repro", "doctor"], timeoutSeconds: 60 },
  ],

  agentPrompt: `\
Reproduce the bug reported on your work item. Read it with \`scarn-get-work-item\`, including its comments.

Follow \`/usr/local/share/bug-repro/skill/reproduce-bug/SKILL.md\` from start to finish. It covers how to investigate, what counts as evidence, the failing test, and how to write \`result.json\` and build the report. This repo's own instructions for starting the app, signing in, test data and tests are in \`.bug-repro/guide.md\`.

This repo is public, so build the report with \`--include-code\`. **It is published as a public link as soon as you finish**, and nobody checks it first. Look at every image and video yourself, and follow the guide's section on what to keep out.

When the report is built, submit its folder with \`scarn-submit-artifact\`, using field "report". Leave that field out of your findings. If you couldn't build a report, don't submit one.

Your other findings repeat \`result.json\`. They become a comment on the issue, so keep \`summary\`, \`cause\` and \`workaround\` within the 200 words the skill allows:
- Copy \`status\`, \`confidence\`, \`title\`, \`tested\`, \`summary\`, \`workaround\` and \`related\`. \`questions\` is \`missingDetails\`.
- \`cause\`: \`cause.summary\`, naming the file and line. The comment already labels it as the likely cause and not confirmed, so don't repeat that.
- \`hasTest\`: whether \`test\` is filled in.
`,

  result: reproduction.extend({
    report: z.artifact
      .bundle({ share: true })
      .nullable()
      .describe("The report folder made by `bug-repro report`"),
  }),
});

const commentInput = reproduction
  .omit({ confidence: true })
  .extend({ report: z.string().nullable() });
type Comment = z.infer<typeof commentInput>;

const HEADLINES: Record<Comment["status"], string> = {
  reproduced: "Reproduced",
  "not-reproduced": "Could not reproduce",
  "already-fixed": "Already fixed",
  "cannot-test": "Can't test this here",
  "needs-details": "More details needed",
  blocked: "Could not run",
};

// A zero-width space keeps text such as @scarn/sdk from notifying anyone.
const plain = (text: string) => text.replace(/@(?=\w)/g, "@\u200b");

function headline({ status, tested }: Comment): string {
  const on = tested === "" ? "" : ` on ${plain(tested)}`;
  return `**${HEADLINES[status]}${on}.**`;
}

export function bugComment(bug: Comment): string {
  const evidence = bug.hasTest
    ? "Full evidence: recording, script and failing test"
    : "Full evidence";
  return [
    `${headline(bug)} ${plain(bug.summary)}`,
    ...(bug.cause === null
      ? []
      : [`**Likely cause (not confirmed):** ${plain(bug.cause)}`]),
    ...(bug.workaround === null
      ? []
      : [`**Workaround:** ${plain(bug.workaround)}`]),
    ...(bug.questions.length === 0
      ? []
      : [
          bug.questions
            .map((question, index) => `${index + 1}. ${plain(question)}`)
            .join("\n"),
        ]),
    ...(bug.related.length === 0
      ? []
      : [`**Related:** ${bug.related.map(plain).join("; ")}`]),
    ...(bug.report === null
      ? []
      : [
          Artifact.link(
            { step: reproduceBug, path: "report" },
            { label: evidence },
          ),
        ]),
  ].join("\n\n");
}

export const draftComment = defineCodeStep({
  key: "draft-bug-comment",
  name: "Draft Comment",
  description: "Draft a comment on the issue for a person to approve.",
  status: "active",
  repo: REPO,
  features: [Features.notifications()],
  inputSchema: commentInput,
  fn: (input) =>
    Notify.create({
      kind: "result_ready",
      title: `Bug repro: ${input.title}`,
      body: bugComment(input),
      priority: "normal",
      suggestedChannels: ["in_app", "work_item_platform_comment"],
    }),
});

const reviewReproduction = decision("review-reproduction", {
  actions: {
    approve: { label: "It shows the bug" },
    reject: { label: "Reject" },
  },
});
const rejected = fail("reproduction-rejected", {
  error: "ReproductionRejected",
});
const blocked = fail("blocked", {
  error: "ReproductionBlocked",
  cause: "The app or a tool could not be run",
});
const done = succeed("done");

export default definePipeline({
  key: "bug-repro",
  title: "Bug Repro",
  start: reproduceBug(),
  flow: [
    reproduceBug
      .settings({ title: "Reproduce", timeoutSeconds: 90 * 60 })
      .next({
        routes: [
          { when: (r) => equal(r.result.status, "blocked"), to: blocked },
          {
            when: (r) =>
              all(
                equal(r.result.status, "reproduced"),
                lessThan(r.result.confidence, 0.8),
              ),
            to: (r) => reviewReproduction({ reproduction: r.result }),
          },
        ],
        otherwise: (r) =>
          draftComment({
            status: r.result.status,
            title: r.result.title,
            tested: r.result.tested,
            summary: r.result.summary,
            cause: r.result.cause,
            workaround: r.result.workaround,
            related: r.result.related,
            questions: r.result.questions,
            hasTest: r.result.hasTest,
            report: r.result.report,
          }),
      }),

    reviewReproduction.next({
      routes: [
        {
          when: (r) => equal(r.result.action, "approve"),
          to: (r) =>
            draftComment({
              status: r.node(reproduceBug).result.status,
              title: r.node(reproduceBug).result.title,
              tested: r.node(reproduceBug).result.tested,
              summary: r.node(reproduceBug).result.summary,
              cause: r.node(reproduceBug).result.cause,
              workaround: r.node(reproduceBug).result.workaround,
              related: r.node(reproduceBug).result.related,
              questions: r.node(reproduceBug).result.questions,
              hasTest: r.node(reproduceBug).result.hasTest,
              report: r.node(reproduceBug).result.report,
            }),
        },
      ],
      otherwise: rejected,
    }),

    draftComment.settings({ title: "Draft comment" }).next(done),
  ],
});

/**
 * The result every reproduction hands back, whatever kind of bug it was.
 * Paths are relative to the folder that holds `result.json`.
 */
import { z } from "zod";

const relativePath = z
  .string()
  .min(1)
  .refine(
    (path) =>
      !/^([/\\]|[a-z]:)/iu.test(path) && !path.split(/[/\\]/u).includes(".."),
    "Use a path inside the result folder",
  );

const MAX_COMMENT_WORDS = 200;
const words = (text) => text.split(/\s+/u).filter(Boolean).length;

export const evidenceSchema = z.object({
  type: z.enum(["video", "screenshot", "transcript", "log"]),
  path: relativePath,
  caption: z.string().min(1).describe("What this shows, in one sentence"),
});

export const resultSchema = z
  .object({
    version: z.literal(1),
    title: z.string().min(1).describe("The bug in one line"),
    issueUrl: z.url({ protocol: /^https?$/u }).nullable(),
    status: z
      .enum([
        "reproduced",
        "not-reproduced",
        "already-fixed",
        "cannot-test",
        "needs-details",
        "blocked",
      ])
      .describe(
        "already-fixed: it happens in an older version but not in the tested one. cannot-test: this environment lacks what the bug needs. needs-details: the report is too thin to try. blocked: the app or a tool could not be run",
      ),
    tested: z
      .string()
      .describe("The version and commit you tried, such as `2.4.1 (a1b2c3d)`"),
    confidence: z
      .number()
      .min(0)
      .max(1)
      .describe("How sure you are that `status` is right"),
    summary: z
      .string()
      .min(1)
      .describe(
        "What you did and saw, ready to post on the issue, with any caveat that changes how far to trust it",
      ),
    expected: z.string(),
    actual: z.string(),
    steps: z
      .array(z.string().min(1))
      .describe("The fewest steps someone else can follow"),
    environment: z.array(z.object({ name: z.string(), value: z.string() })),
    evidence: z.array(evidenceSchema),
    script: relativePath
      .nullable()
      .describe("The recording script that replays the reproduction"),
    cause: z
      .object({ summary: z.string(), locations: z.array(z.string()) })
      .nullable()
      .describe("The likely cause. Published only with `--include-code`"),
    workaround: z
      .string()
      .min(1)
      .nullable()
      .describe("What someone can do until it is fixed, if you tried it"),
    related: z
      .array(z.string().min(1))
      .describe("Related issues or changes, each with why it matters"),
    test: z
      .object({
        patch: relativePath.describe("`git diff` of the test files only"),
        command: z.string().min(1).describe("Runs just this test"),
        output: relativePath.describe("The real output of the failing run"),
        covers: z
          .string()
          .min(1)
          .describe("What it checks, and what part of the bug it doesn't"),
      })
      .nullable()
      .describe("A test you saw fail because of this bug"),
    missingDetails: z
      .array(z.string())
      .describe("Questions for the reporter, most important first"),
    limitations: z
      .array(z.string())
      .describe("Anything set up by hand, simulated, skipped or not checked"),
  })
  .superRefine((result, context) => {
    const require = (ok, path, message) => {
      if (!ok) context.addIssue({ code: "custom", path: [path], message });
    };
    if (result.status === "reproduced") {
      require(result.steps.length > 0, "steps", "A reproduced bug needs steps");
      require(result.evidence.length >
        0, "evidence", "A reproduced bug needs evidence");
      require(result.actual !== "", "actual", "Say what happened");
      require(result.expected !== "", "expected", "Say what should happen");
    }
    require(result.evidence.filter((item) => item.type === "video").length <=
      1, "evidence", "Use one video. Show the rest as screenshots");
    const count = words(
      [result.summary, result.cause?.summary, result.workaround]
        .filter(Boolean)
        .join(" "),
    );
    require(count <=
      MAX_COMMENT_WORDS, "summary", `summary, cause and workaround are ${count} words together. The limit is ${MAX_COMMENT_WORDS}`);
    if (!["needs-details", "blocked"].includes(result.status)) {
      require(result.tested !== "", "tested", "Say which version you tried");
    }
    if (result.status === "needs-details") {
      require(result.missingDetails.length >
        0, "missingDetails", "Say what the reporter needs to add");
    }
  });

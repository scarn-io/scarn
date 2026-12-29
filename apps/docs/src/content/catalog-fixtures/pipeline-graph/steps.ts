import { z } from "zod";
import { defineCodeStep } from "@scarn/sdk/steps";

const notRun = (): never => {
  throw new Error("fixture steps never run");
};

const plan = z.object({
  requiresHumanApproval: z.boolean(),
  summary: z.string(),
});

export const proposeFix = defineCodeStep({
  key: "propose-fix",
  name: "Propose fix",
  inputSchema: z.object({
    title: z.string(),
    feedback: z.string().nullable().optional(),
  }),
  resultSchema: plan,
  fn: notRun,
});

export const applyFix = defineCodeStep({
  key: "apply-fix",
  name: "Apply fix",
  inputSchema: z.object({ plan }),
  resultSchema: z.object({ applied: z.boolean() }),
  fn: notRun,
});

export const classify = defineCodeStep({
  key: "classify-step",
  name: "Classify",
  resultSchema: z.object({ severity: z.enum(["critical", "minor"]) }),
  fn: notRun,
});

export const pageOncall = defineCodeStep({
  key: "page-oncall-step",
  name: "Page",
  fn: notRun,
});
export const fileTicket = defineCodeStep({
  key: "file-ticket-step",
  name: "Ticket",
  fn: notRun,
});
export const intake = defineCodeStep({
  key: "intake-step",
  name: "Intake",
  fn: notRun,
});
export const analyze = defineCodeStep({
  key: "analyze-step",
  name: "Analyze",
  fn: notRun,
});
export const summarize = defineCodeStep({
  key: "summarize-step",
  name: "Summarize",
  fn: notRun,
});

const fixResult = z.object({ testsPass: z.boolean() });

export const fix = defineCodeStep({
  key: "fix",
  name: "Fix",
  inputSchema: z.object({
    title: z.string(),
    previousAttempt: fixResult.optional(),
  }),
  resultSchema: fixResult,
  fn: notRun,
});

const review = z.object({ approved: z.boolean() });

export const planChanges = defineCodeStep({
  key: "plan-changes",
  name: "Plan changes",
  inputSchema: z.object({ request: z.string() }),
  resultSchema: z.object({ files: z.array(z.string()), summary: z.string() }),
  fn: notRun,
});

export const editFile = defineCodeStep({
  key: "edit-file",
  name: "Edit file",
  inputSchema: z.object({ file: z.string(), planSummary: z.string() }),
  resultSchema: z.object({ path: z.string(), diff: z.string() }),
  fn: notRun,
});

export const reviewEdit = defineCodeStep({
  key: "review-edit",
  name: "Review edit",
  inputSchema: z.object({ path: z.string(), diff: z.string() }),
  resultSchema: review,
  fn: notRun,
});

export const openPr = defineCodeStep({
  key: "open-pr",
  name: "Open PR",
  inputSchema: z.object({ request: z.string(), reviews: z.array(review) }),
  resultSchema: z.object({ url: z.string() }),
  fn: notRun,
});

export const classifyIssue = defineCodeStep({
  key: "classify-issue",
  name: "Classify issue",
  inputSchema: z.object({ title: z.string() }),
  resultSchema: z.object({
    appUrl: z.string(),
    category: z.string(),
    summary: z.string(),
    affectedPages: z.array(z.string()),
  }),
  fn: notRun,
});

export const reproduceBug = defineCodeStep({
  key: "reproduce-bug",
  name: "Reproduce bug",
  inputSchema: z.object({ appUrl: z.string() }),
  resultSchema: z.object({ observedBehavior: z.string() }),
  fn: notRun,
});

export const notifySecurity = defineCodeStep({
  key: "notify-security",
  name: "Notify security",
  inputSchema: z.object({ summary: z.string() }),
  resultSchema: z.object({ notes: z.string() }),
  fn: notRun,
});

export const writeFailingTest = defineCodeStep({
  key: "write-failing-test",
  name: "Write failing test",
  inputSchema: z.object({
    observedBehavior: z.string(),
    securityNotes: z.string().optional(),
  }),
  resultSchema: z.object({ testPath: z.string() }),
  fn: notRun,
});

export const captureScreenshot = defineCodeStep({
  key: "capture-screenshot",
  name: "Capture screenshot",
  inputSchema: z.object({ url: z.string() }),
  resultSchema: z.object({ url: z.string() }),
  fn: notRun,
});

export const addToBacklog = defineCodeStep({
  key: "add-to-backlog",
  name: "Add to backlog",
  inputSchema: z.object({ summary: z.string() }),
  resultSchema: z.object({ id: z.string() }),
  fn: notRun,
});

export const summariseFindings = defineCodeStep({
  key: "summarise-findings",
  name: "Summarise findings",
  inputSchema: z.object({
    failingTest: z.string().optional(),
    screenshots: z.array(z.string()),
  }),
  resultSchema: z.object({ text: z.string() }),
  fn: notRun,
});

/** The catalog and document builders `validateAutomation`'s tests share. */
import type { AutomationCatalog } from "../../src/automations";

export const catalog: AutomationCatalog = {
  steps: {
    plan: {
      inputSchema: { type: "object", properties: {} },
      resultSchema: { type: "object" },
      errors: [],
    },
    research: {
      inputSchema: {
        type: "object",
        properties: {
          question: { type: "string" },
          tags: { type: "array", items: { type: "string" } },
        },
        required: ["question"],
        additionalProperties: false,
      },
      resultSchema: { type: "object" },
      errors: [],
    },
  },
  pipelines: new Map([
    ["bugfix", undefined],
    [
      "triage",
      {
        type: "object",
        properties: { ticket: { type: "string" }, summary: { type: "string" } },
        required: ["ticket", "summary"],
        additionalProperties: false,
      },
    ],
  ]),
  automations: new Map([
    ["wayfinder", "workItem"],
    ["triage", "project"],
  ]),
};

export const wayfinder = (rules: object[]) => ({
  kind: "automation",
  schemaVersion: 1,
  key: "wayfinder",
  scope: "workItem",
  rules,
});

export const project = (rules: object[]) => ({
  kind: "automation",
  schemaVersion: 1,
  key: "triage",
  scope: "project",
  rules,
});

export const research = (args: object, event = "child.ready") => ({
  key: "research",
  event,
  next: { routes: [{ kind: "step", to: "research", args, on: "workItem" }] },
});

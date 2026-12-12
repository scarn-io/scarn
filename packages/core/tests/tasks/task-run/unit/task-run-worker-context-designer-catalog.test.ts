import { describe, expect, test } from "bun:test";
import {
  buildDesignerCatalogLines,
  summarizeSchema,
  type CatalogAutomation,
  type CatalogPipeline,
  type CatalogStep,
  type DesignerCatalog,
} from "@/tasks/task-run/application/task-run-worker-context-designer-catalog";

const EMPTY: DesignerCatalog = { steps: [], pipelines: [], automations: [] };

const step = (
  key: string,
  overrides: Partial<CatalogStep> = {},
): CatalogStep => ({
  key,
  name: `Step ${key}`,
  description: null,
  kind: "user_defined",
  input: { properties: [], required: [] },
  result: { properties: [], required: [] },
  sideEffects: false,
  ...overrides,
});

const pipeline = (key: string): CatalogPipeline => ({
  key,
  title: `Pipeline ${key}`,
  input: { properties: [], required: [] },
});

const automation = (
  key: string,
  overrides: Partial<CatalogAutomation> = {},
): CatalogAutomation => ({
  key,
  title: null,
  scope: "project",
  enabled: true,
  starts: [],
  ...overrides,
});

describe("summarizeSchema", () => {
  test("lists property names sorted, with the required ones", () => {
    expect(
      summarizeSchema({
        type: "object",
        properties: { title: {}, body: {} },
        required: ["title"],
      }),
    ).toEqual({ properties: ["body", "title"], required: ["title"] });
  });

  test("a schema without properties, or not an object, has none", () => {
    expect(summarizeSchema(true)).toEqual({ properties: [], required: [] });
    expect(summarizeSchema({ type: "object" })).toEqual({
      properties: [],
      required: [],
    });
  });
});

describe("buildDesignerCatalogLines", () => {
  test("an empty catalog says each list is empty", () => {
    const lines = buildDesignerCatalogLines(EMPTY);
    expect(lines.slice(1)).toEqual([
      "Step definitions: none.",
      "Active pipelines: none.",
      "Automations: none.",
    ]);
    expect(lines[0]).toStartWith("Project catalog:");
  });

  test("one line per item, with schemas, kind, side effects and targets", () => {
    const lines = buildDesignerCatalogLines({
      steps: [
        step("triage", {
          description: "Labels a bug.\nMore detail here.",
          input: { properties: ["issue", "repo"], required: ["issue"] },
          result: { properties: ["label"], required: [] },
          sideEffects: true,
        }),
        step("chat", { kind: "code", result: null }),
      ],
      pipelines: [
        {
          key: "bugs",
          title: "Bug triage",
          input: { properties: ["issue"], required: ["issue"] },
        },
      ],
      automations: [
        automation("on_bug", {
          title: "Triage new bugs",
          enabled: false,
          starts: ["pipeline bugs"],
        }),
        automation("per_item", { scope: "workItem", enabled: false }),
      ],
    });
    expect(lines.slice(1)).toEqual([
      "Step definitions:",
      "- `chat` (code, no side effects): Step chat. Input: none. Result: conversation.",
      "- `triage` (agent, side effects): Step triage: Labels a bug. Input: issue*, repo. Result: label.",
      "Active pipelines:",
      "- `bugs`: Bug triage. Input: issue*.",
      "Automations:",
      "- `on_bug` (project, disabled): Triage new bugs. Starts: pipeline bugs.",
      "- `per_item` (work item).",
    ]);
  });

  test("lists are sorted by key and capped, saying how many more there are", () => {
    const lines = buildDesignerCatalogLines(
      {
        ...EMPTY,
        pipelines: ["d", "b", "a", "c"].map(pipeline),
      },
      2,
    );
    expect(lines.slice(2, 6)).toEqual([
      "Active pipelines:",
      "- `a`: Pipeline a. Input: none.",
      "- `b`: Pipeline b. Input: none.",
      "- and 2 more",
    ]);
  });
});

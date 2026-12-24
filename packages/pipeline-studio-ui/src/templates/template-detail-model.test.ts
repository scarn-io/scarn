import { describe, expect, test } from "bun:test";
import type { StudioNode } from "../graph/studio-graph-types";
import { DETACHED_NODE_TYPE } from "../graph/studio-graph-visuals";
import {
  baseKeyError,
  buildTemplateGraph,
  describeGrants,
  detachedNodeId,
  detachedStepNotice,
  findTemplateStep,
  formatRepoAccess,
  formatRepoBranches,
  formatRuntime,
  missingRequiredParameters,
  optionsToSubmit,
  useSuccessMessage,
  useTarget,
} from "./template-detail-model";
import type {
  TemplateConflicts,
  TemplateDetail,
  TemplateParameter,
  TemplateStepPreview,
} from "./templates-api";

function stepNode(id: string, x: number, y: number): StudioNode {
  return {
    id,
    position: { x, y },
    data: {
      label: id,
      kind: "step",
      stepKey: id,
      issues: [],
      shape: { kind: "none" },
    },
  };
}

function stepPreview(key: string): TemplateStepPreview {
  return {
    key,
    name: `${key} step`,
    description: null,
    prompt: `Do ${key}.`,
    environment: null,
    repo: { mode: "readOnly" },
    grants: [],
    turns: null,
    inputSchema: null,
    resultSchema: null,
  };
}

const NO_CONFLICTS: TemplateConflicts = {
  baseKeyTaken: false,
  takenStepKeys: [],
  nextBaseKey: "wayfinder",
};

function detail(overrides: Partial<TemplateDetail> = {}): TemplateDetail {
  return {
    key: "wayfinder",
    ref: "scarn/wayfinder",
    name: "Wayfinder",
    pitch: "Plans.",
    tags: [],
    entry: { kind: "pipeline", key: "wayfinder" },
    stepCount: 3,
    parameters: [],
    conflicts: NO_CONFLICTS,
    descriptionMarkdown: "",
    stepKeys: ["plan", "research", "grilling"],
    preview: {
      pipeline: {
        key: "wayfinder",
        name: "Wayfinder",
        nodes: [stepNode("plan", 0, 100)],
        edges: [],
      },
      steps: [
        stepPreview("plan"),
        stepPreview("research"),
        stepPreview("grilling"),
      ],
      errors: [],
    },
    ...overrides,
  };
}

const param = (key: string, required: boolean): TemplateParameter => ({
  key,
  label: key,
  type: "textarea",
  required,
});

describe("runtime and repository labels", () => {
  test.each([
    [null, "Repository default"],
    [{ kind: "inline" }, "Repository default"],
    [{ kind: "inline", runtime: { kind: "devcontainer" } }, "Devcontainer"],
    [
      {
        kind: "inline",
        runtime: { kind: "devcontainer", config: ".devcontainer/test.json" },
      },
      "Devcontainer (.devcontainer/test.json)",
    ],
    [
      { kind: "inline", runtime: { kind: "managed", id: "bun1" } },
      "Managed container (bun1)",
    ],
    [{ kind: "inline", runtime: { kind: "host" } }, "Host"],
    [
      { kind: "inline", runtime: { kind: "image", ref: "ghcr.io/acme/agent:1" } },
      "Image: ghcr.io/acme/agent:1",
    ],
    [{ kind: "named", name: "shared" }, "Named environment (shared)"],
  ] as const)("formats %s runtime with its details", (environment, label) => {
    expect(formatRuntime(environment)).toBe(label);
  });

  test("distinguishes the shared read-write default from explicit policies", () => {
    expect(formatRepoAccess(null)).toBe("Read and write (default)");
    expect(formatRepoAccess({ mode: "readOnly" })).toBe("Read-only");
    expect(
      formatRepoAccess({
        mode: "readWrite",
        message: null,
        onPushFailure: "fail",
      }),
    ).toBe("Read and write");
  });

  test("formats repo branches with their defaults", () => {
    expect(formatRepoBranches(null)).toBe(
      "Base: previous step's branch, else project or remote default; commits to a new branch",
    );
    expect(
      formatRepoBranches({
        mode: "readOnly",
        baseBranch: "develop",
      }),
    ).toBe("Base develop");
    expect(
      formatRepoBranches({
        mode: "readWrite",
        baseBranch: "ephemeral-{{env.TICKET}}",
        workBranch: { kind: "base" },
      }),
    ).toBe(
      "Base ephemeral-{{env.TICKET}}; commits onto the branch it started from",
    );
  });
});

describe("buildTemplateGraph", () => {
  test("draws steps the graph doesn't run as detached nodes right of it", () => {
    const { nodes } = buildTemplateGraph(detail());
    const detached = nodes.filter((node) => node.data.kind === "detached");

    expect(detached.map((node) => node.id)).toEqual([
      detachedNodeId("research"),
      detachedNodeId("grilling"),
    ]);
    for (const node of detached) {
      expect(node.type).toBe(DETACHED_NODE_TYPE);
      expect(node.position.x).toBeGreaterThan(240);
    }
    expect(detached[0]?.data.label).toBe("research step");
    expect(detached[0]?.position.y).toBe(100);
    expect(detached[1]?.position.y).toBeGreaterThan(100);
  });

  test("gives detached steps no edges", () => {
    expect(buildTemplateGraph(detail()).edges).toEqual([]);
  });

  test("draws every step detached for an automation, which has no graph", () => {
    const template = detail({
      entry: { kind: "automation", key: "wayfinder" },
      preview: { ...detail().preview, pipeline: null },
    });
    const { nodes, edges } = buildTemplateGraph(template);
    expect(nodes.map((node) => node.id)).toEqual([
      detachedNodeId("plan"),
      detachedNodeId("research"),
      detachedNodeId("grilling"),
    ]);
    expect(nodes.every((node) => node.data.kind === "detached")).toBe(true);
    expect(nodes[0]?.position).toEqual({ x: 0, y: 0 });
    expect(edges).toEqual([]);
  });

  test("returns the pipeline graph untouched when it runs every step", () => {
    const template = detail({
      preview: { ...detail().preview, steps: [stepPreview("plan")] },
    });
    const graph = buildTemplateGraph(template);
    expect(graph.nodes).toBe(template.preview.pipeline?.nodes ?? []);
  });
});

describe("findTemplateStep", () => {
  test("finds the step a graph or detached node shows", () => {
    const { nodes } = buildTemplateGraph(detail());
    const steps = detail().preview.steps;
    expect(
      nodes.map((node) => findTemplateStep(steps, node)?.key ?? null),
    ).toEqual(["plan", "research", "grilling"]);
  });
});

test("detachedStepNotice says what starts a detached step", () => {
  expect(detachedStepNotice("automation")).toContain("automation's rules");
  expect(detachedStepNotice("pipeline")).toContain("an agent starts it");
});

describe("useTarget", () => {
  test("writes the entry's default base key when it's free", () => {
    expect(useTarget(detail())).toEqual({
      entryKey: "wayfinder",
      file: ".scarn/pipeline-builder/wayfinder.ts",
      renamed: false,
    });
  });

  test("writes the next numbered key when it's taken", () => {
    expect(
      useTarget(
        detail({
          conflicts: {
            baseKeyTaken: true,
            takenStepKeys: [],
            nextBaseKey: "wayfinder-2",
          },
        }),
      ),
    ).toEqual({
      entryKey: "wayfinder-2",
      file: ".scarn/pipeline-builder/wayfinder-2.ts",
      renamed: true,
    });
  });
});

describe("parameter values", () => {
  test("only unfilled required parameters are missing", () => {
    const params = [param("a", true), param("b", false)];
    expect(missingRequiredParameters(params, { a: " ", b: "" })).toEqual(["a"]);
    expect(missingRequiredParameters(params, { a: "x", b: "" })).toEqual([]);
  });

  test("blank values are left out so the entry's defaults apply", () => {
    const params = [param("a", true), param("b", false)];
    expect(optionsToSubmit(params, { a: "x", b: "  " })).toEqual({
      ok: true,
      options: { a: "x" },
    });
  });

  test("json values are parsed, naming a field that isn't JSON", () => {
    const keys = { ...param("keys", true), type: "json" as const };
    expect(optionsToSubmit([keys], { keys: '["ABC"]' })).toEqual({
      ok: true,
      options: { keys: ["ABC"] },
    });
    expect(optionsToSubmit([keys], { keys: "[ABC" })).toEqual({
      ok: false,
      error: `${keys.label} must be valid JSON.`,
    });
  });

  test("a blank or valid base key has no error", () => {
    expect(baseKeyError("")).toBeNull();
    expect(baseKeyError("wayfinder-2")).toBeNull();
    expect(baseKeyError("Bad Key")).not.toBeNull();
  });
});

describe("describeGrants", () => {
  test("is None for no grants", () => {
    expect(describeGrants([])).toBe("None");
  });

  test("lists each grant's action and scope, with its labels", () => {
    expect(
      describeGrants([
        { resource: "workItem", action: "read", scope: "self" },
        {
          resource: "workItem",
          action: "create",
          scope: "children",
          labels: ["wayfinder:research", "wayfinder:prototype"],
        },
        { resource: "workItem", action: "close", scope: "self" },
      ]),
    ).toBe(
      "read self; create children: wayfinder:research, wayfinder:prototype; close self",
    );
  });

  test("shows a project grant's keyPrefix, and update on project without labels", () => {
    expect(
      describeGrants([
        {
          resource: "workItem",
          action: "create",
          scope: "project",
          labels: ["jira"],
          keyPrefix: "ACME-",
        },
        { resource: "workItem", action: "update", scope: "project" },
      ]),
    ).toBe("create project (keys ACME-*): jira; update project");
  });
});

describe("useSuccessMessage", () => {
  test("gives the path, push command and a default.ts route to the pipeline", () => {
    expect(
      useSuccessMessage({
        file: "wayfinder-2.ts",
        entry: { kind: "pipeline", key: "wayfinder-2" },
      }),
    ).toEqual({
      path: ".scarn/pipeline-builder/wayfinder-2.ts",
      entryKey: "wayfinder-2",
      pushCommand: "scarn pipelines push",
      importSnippet: 'import wayfinder2 from "./wayfinder-2";',
      routeSnippet: "{ when: (r) => …, to: wayfinder2 }",
      automationFile: "default.ts",
    });
  });

  test("an automation entry routes to attach(x)", () => {
    const message = useSuccessMessage({
      file: "wayfinder.ts",
      entry: { kind: "automation", key: "wayfinder" },
    });
    expect(message.routeSnippet).toBe(
      "{ when: (r) => …, to: attach(wayfinder) }",
    );
  });
});

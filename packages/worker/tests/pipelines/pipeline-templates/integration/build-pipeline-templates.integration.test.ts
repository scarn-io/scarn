/**
 * Every template, rendered with its defaults into a scaffolded builder
 * directory, must build with no errors. This catches template drift whenever
 * the SDK changes.
 */
import { describe, expect, test } from "bun:test";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { findArtifactFields } from "@scarn/sdk/contracts/artifacts";
import { buildPipelineDocuments } from "../../../../src/pipelines/pipeline-definitions/application/build-pipeline-documents";
import { scaffoldPipelineBuilderDirectory } from "../../../../src/pipelines/pipeline-definitions/infra/pipeline-builder-scaffolder";
import { listPipelineTemplates } from "../../../../src/pipelines/pipeline-templates/application/list-pipeline-templates";
import { renderPipelineTemplate } from "../../../../src/pipelines/pipeline-templates/application/render-pipeline-template";
import { buildPipelineTemplatePreview } from "../../../../src/pipelines/pipeline-templates/application/build-pipeline-template-preview";

const WORKER_NODE_MODULES = resolve(
  import.meta.dir,
  "../../../../node_modules",
);

function makeBuilderDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "scarn-pipeline-template-test-"));
  scaffoldPipelineBuilderDirectory(dir, "0.0.0");
  symlinkSync(WORKER_NODE_MODULES, join(dir, "node_modules"), "dir");
  writeFileSync(join(dir, "bun.lock"), "");
  return dir;
}

type BuiltRoute = {
  kind: string;
  to?: string;
  on?: string;
  when?: { value?: string };
};
type BuiltAutomation = {
  kind: string;
  key: string;
  scope: string;
  rules: {
    key: string;
    event: string;
    next: { routes: BuiltRoute[]; otherwise?: BuiltRoute };
  }[];
};

describe("pipeline templates build", () => {
  test("wayfinder preview keeps inline runtime and top-level repository policies", async () => {
    const dir = makeBuilderDir();
    try {
      const template = listPipelineTemplates().find(
        (entry) => entry.key === "wayfinder",
      );
      if (!template) throw new Error("No wayfinder template");
      const preview = await buildPipelineTemplatePreview(template, {
        builderDir: dir,
        cliVersion: "0.0.0",
      });
      expect(preview.errors).toEqual([]);
      expect(preview.steps).toHaveLength(4);
      for (const step of preview.steps) {
        expect(step.environment).toMatchObject({
          kind: "inline",
          runtime: { kind: "devcontainer" },
        });
        expect(step).not.toHaveProperty("runtime");
        expect(step.environment).not.toHaveProperty("repo");
        expect(step.repo?.mode).toBe(
          step.key === "prototype" ? "readWrite" : "readOnly",
        );
      }
      expect(
        preview.steps.find((step) => step.key === "prototype")?.repo,
      ).toMatchObject({
        message: "wayfinder prototype: {{workItem.title}}",
        onPushFailure: "warn",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  test("wayfinder prototype declares an optional prototype bundle shared by link", async () => {
    const dir = makeBuilderDir();
    try {
      const template = listPipelineTemplates().find(
        (entry) => entry.key === "wayfinder",
      );
      if (!template) throw new Error("No wayfinder template");
      const preview = await buildPipelineTemplatePreview(template, {
        builderDir: dir,
        cliVersion: "0.0.0",
      });
      const fields = findArtifactFields(
        preview.steps.find((step) => step.key === "prototype")?.resultSchema ??
          {},
      );
      expect(fields).toEqual([
        expect.objectContaining({
          path: "prototype",
          nullable: true,
          share: true,
          bundle: { entry: "index.html" },
        }),
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  for (const template of listPipelineTemplates()) {
    test(`"${template.key}" renders with defaults and builds with no errors`, async () => {
      const dir = makeBuilderDir();
      try {
        const file = join(dir, `${template.entry.key}.ts`);
        writeFileSync(
          file,
          renderPipelineTemplate(template, { cliVersion: "0.0.0" }),
        );

        const result = await buildPipelineDocuments({
          builderDir: dir,
          files: [file],
        });

        expect(result.files.flatMap((report) => report.errors)).toEqual([]);
        expect(result.ok).toBe(true);
        expect(result.files[0]?.key).toBe(template.entry.key);
        expect(result.files[0]?.kind).toBe(template.entry.kind);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 30_000);
  }

  test("wayfinder builds, under a new key, as a work-item automation routing children by label", async () => {
    const dir = makeBuilderDir();
    try {
      const template = listPipelineTemplates().find(
        (t) => t.key === "wayfinder",
      );
      if (template === undefined) throw new Error("No wayfinder template");
      const file = join(dir, "wayfinder-2.ts");
      writeFileSync(
        file,
        renderPipelineTemplate(template, {
          cliVersion: "0.0.0",
          entryKey: "wayfinder-2",
        }),
      );

      const result = await buildPipelineDocuments({
        builderDir: dir,
        files: [file],
      });
      expect(result.ok).toBe(true);

      const document = JSON.parse(
        readFileSync(join(dir, "wayfinder-2.json"), "utf8"),
      ) as BuiltAutomation;
      expect(document).toMatchObject({
        kind: "automation",
        key: "wayfinder-2",
        scope: "workItem",
      });
      expect(
        document.rules.map((rule) => ({
          key: rule.key,
          event: rule.event,
          routes: rule.next.routes.map((route) => [route.to, route.on]),
          otherwise: rule.next.otherwise,
        })),
      ).toEqual([
        {
          key: "plan-on-attach",
          event: "self.attached",
          routes: [["plan", "workItem"]],
          otherwise: undefined,
        },
        {
          key: "route-ready-children",
          event: "child.ready",
          routes: [
            ["research", "child"],
            ["prototype", "child"],
            ["grilling", "child"],
          ],
          otherwise: undefined,
        },
        {
          key: "replan-on-child-closed",
          event: "child.closed",
          routes: [["plan", "workItem"]],
          otherwise: undefined,
        },
      ]);
      expect(
        document.rules[1]?.next.routes.map((route) => route.when?.value),
      ).toEqual([
        "wayfinder:research",
        "wayfinder:prototype",
        "wayfinder:grilling",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

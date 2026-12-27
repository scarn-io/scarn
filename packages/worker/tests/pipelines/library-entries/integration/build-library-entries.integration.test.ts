/**
 * Every library entry the studio offers, rendered with its example options
 * into a scaffolded builder directory, must build with no errors. This
 * catches drift whenever the SDK changes.
 */
import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { findArtifactFields } from "@scarn/sdk/contracts/artifacts";
import { collectBuiltDocuments } from "@scarn/sdk/push";
import { buildPipelineDocuments } from "../../../../src/pipelines/pipeline-definitions/application/build-pipeline-documents";
import { scaffoldPipelineBuilderDirectory } from "../../../../src/pipelines/pipeline-definitions/infra/pipeline-builder-scaffolder";
import {
  findLibraryEntry,
  listLibraryEntries,
  toLibraryEntryCard,
} from "../../../../src/pipelines/library-entries/application/list-library-entries";
import { renderLibraryEntryModule } from "../../../../src/pipelines/library-entries/application/render-library-entry-module";
import { buildLibraryEntryPreview } from "../../../../src/pipelines/library-entries/application/build-library-entry-preview";

const WORKER_NODE_MODULES = resolve(
  import.meta.dir,
  "../../../../node_modules",
);

function makeBuilderDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "scarn-library-entry-test-"));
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

describe("library entries build", () => {
  test("wayfinder preview keeps inline runtime and top-level repository policies", async () => {
    const dir = makeBuilderDir();
    try {
      const wayfinder = findLibraryEntry("wayfinder");
      if (!wayfinder) throw new Error("No wayfinder entry");
      const preview = await buildLibraryEntryPreview(wayfinder, {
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
          step.key === "wayfinder-prototype" ? "readWrite" : "readOnly",
        );
      }
      expect(
        preview.steps.find((step) => step.key === "wayfinder-prototype")?.repo,
      ).toMatchObject({
        message: "wayfinder prototype: {{input.title}}",
        onPushFailure: "warn",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  test("a pipeline preview's step cards carry footers", async () => {
    const dir = makeBuilderDir();
    try {
      const entry = findLibraryEntry("web-repro-playwright");
      if (!entry) throw new Error("No web-repro-playwright entry");
      const preview = await buildLibraryEntryPreview(entry, {
        builderDir: dir,
        cliVersion: "0.0.0",
      });
      const stepNodes =
        preview.pipeline?.nodes.filter((node) => node.data.kind === "step") ??
        [];
      expect(stepNodes.length).toBeGreaterThan(0);
      for (const node of stepNodes) {
        expect(node.data.footer?.lead).not.toBeNull();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  test("wayfinder prototype declares an optional prototype bundle shared by link", async () => {
    const dir = makeBuilderDir();
    try {
      const wayfinder = findLibraryEntry("wayfinder");
      if (!wayfinder) throw new Error("No wayfinder entry");
      const preview = await buildLibraryEntryPreview(wayfinder, {
        builderDir: dir,
        cliVersion: "0.0.0",
      });
      const fields = findArtifactFields(
        preview.steps.find((step) => step.key === "wayfinder-prototype")
          ?.resultSchema ?? {},
      );
      expect(fields).toHaveLength(1);
      expect(fields[0]).toMatchObject({
        path: "prototype",
        nullable: true,
        share: true,
        bundle: { entry: "index.html" },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  for (const libraryEntry of listLibraryEntries()) {
    test(`"${libraryEntry.key}" renders with example options and builds with no errors`, async () => {
      const dir = makeBuilderDir();
      try {
        const { entry } = toLibraryEntryCard(libraryEntry);
        const file = join(dir, `${entry.key}.ts`);
        writeFileSync(
          file,
          renderLibraryEntryModule(libraryEntry, { cliVersion: "0.0.0" }),
        );

        const result = await buildPipelineDocuments({
          builderDir: dir,
          files: [file],
        });

        expect(result.files.flatMap((report) => report.errors)).toEqual([]);
        expect(result.ok).toBe(true);
        expect(result.files[0]?.key).toBe(entry.key);
        expect(result.files[0]?.kind).toBe(entry.kind);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 30_000);
  }

  test("wayfinder builds, under a new key, as a work-item automation routing children by label", async () => {
    const dir = makeBuilderDir();
    try {
      const wayfinder = findLibraryEntry("wayfinder");
      if (wayfinder === undefined) throw new Error("No wayfinder entry");
      const file = join(dir, "wayfinder-2.ts");
      writeFileSync(
        file,
        renderLibraryEntryModule(wayfinder, {
          cliVersion: "0.0.0",
          baseKey: "wayfinder-2",
        }),
      );

      const result = await buildPipelineDocuments({
        builderDir: dir,
        files: [file],
      });
      expect(result.ok).toBe(true);

      const document = JSON.parse(
        readFileSync(join(dir, "wayfinder-2.automation.json"), "utf8"),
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
          routes: [["wayfinder-2-plan", "workItem"]],
          otherwise: undefined,
        },
        {
          key: "route-ready-children",
          event: "child.ready",
          routes: [
            ["wayfinder-2-research", "child"],
            ["wayfinder-2-prototype", "child"],
            ["wayfinder-2-grilling", "child"],
          ],
          otherwise: undefined,
        },
        {
          key: "replan-on-child-closed",
          event: "child.closed",
          routes: [["wayfinder-2-plan", "workItem"]],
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

  test("a setup (bug-repro) builds its pipeline and its automation under one key, and push collects both", async () => {
    const dir = makeBuilderDir();
    try {
      const bugRepro = findLibraryEntry("bug-repro");
      if (bugRepro === undefined) throw new Error("No bug-repro entry");
      expect(toLibraryEntryCard(bugRepro).entry.kind).toBe("pipeline");
      const file = join(dir, "bug-repro.ts");
      writeFileSync(
        file,
        renderLibraryEntryModule(bugRepro, { cliVersion: "0.0.0" }),
      );

      const result = await buildPipelineDocuments({
        builderDir: dir,
        files: [file],
      });
      expect(result.files.flatMap((report) => report.errors)).toEqual([]);
      expect(result.ok).toBe(true);
      expect(
        result.files.map((report) => [
          report.kind,
          report.key,
          basename(report.jsonPath ?? ""),
        ]),
      ).toEqual([
        ["pipeline", "bug-repro", "bug-repro.json"],
        ["automation", "bug-repro", "bug-repro.automation.json"],
      ]);

      expect(
        collectBuiltDocuments(dir)
          .filter((document) => document.key === "bug-repro")
          .map((document) => [document.kind, document.key, document.file]),
      ).toEqual([
        ["automation", "bug-repro", "bug-repro.automation.json"],
        ["pipeline", "bug-repro", "bug-repro.json"],
      ]);

      const check = await buildPipelineDocuments({
        builderDir: dir,
        files: [file],
        check: true,
      });
      expect(check.files.map((report) => report.status)).toEqual([
        "unchanged",
        "unchanged",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  test("an automation built to a legacy <key>.json is moved to <key>.automation.json", async () => {
    const dir = makeBuilderDir();
    try {
      const wayfinder = findLibraryEntry("wayfinder");
      if (wayfinder === undefined) throw new Error("No wayfinder entry");
      const file = join(dir, "wayfinder.ts");
      writeFileSync(
        file,
        renderLibraryEntryModule(wayfinder, { cliVersion: "0.0.0" }),
      );
      await buildPipelineDocuments({ builderDir: dir, files: [file] });
      const built = readFileSync(
        join(dir, "wayfinder.automation.json"),
        "utf8",
      );
      rmSync(join(dir, "wayfinder.automation.json"));
      writeFileSync(join(dir, "wayfinder.json"), built);
      expect(
        collectBuiltDocuments(dir)
          .filter((d) => d.key === "wayfinder")
          .map((d) => [d.kind, d.file]),
      ).toEqual([["automation", "wayfinder.json"]]);

      const check = await buildPipelineDocuments({
        builderDir: dir,
        files: [file],
        check: true,
      });
      expect(check.files[0]?.status).toBe("stale");
      expect(existsSync(join(dir, "wayfinder.json"))).toBe(true);

      const rebuilt = await buildPipelineDocuments({
        builderDir: dir,
        files: [file],
      });
      expect(rebuilt.files[0]?.status).toBe("written");
      expect(existsSync(join(dir, "wayfinder.json"))).toBe(false);
      expect(readFileSync(join(dir, "wayfinder.automation.json"), "utf8")).toBe(
        built,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

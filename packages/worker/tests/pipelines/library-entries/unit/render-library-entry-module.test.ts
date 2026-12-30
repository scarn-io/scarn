import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { collectDefinitionsFromDirectory } from "@scarn/sdk/push";
import {
  findLibraryEntry,
  libraryEntryParameters,
  listLibraryEntries,
  toLibraryEntryCard,
} from "../../../../src/pipelines/library-entries/application/list-library-entries";
import {
  exportNameOf,
  renderLibraryEntryModule,
} from "../../../../src/pipelines/library-entries/application/render-library-entry-module";
import {
  checkLibraryEntryConflicts,
  nextFreeBaseKey,
  useLibraryEntry,
} from "../../../../src/pipelines/library-entries/application/use-library-entry";
import type { LibraryEntry } from "@scarn/sdk/library";

const WORKER_NODE_MODULES = resolve(
  import.meta.dir,
  "../../../../node_modules",
);

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeBuilderDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "scarn-library-entry-test-"));
  dirs.push(dir);
  symlinkSync(WORKER_NODE_MODULES, join(dir, "node_modules"), "dir");
  return dir;
}

function entry(key: string): LibraryEntry {
  const found = findLibraryEntry(key);
  if (found === undefined) throw new Error(`No library entry "${key}"`);
  return found;
}

const NONE = { stepKeys: [], entryKeys: [] };

describe("listLibraryEntries", () => {
  test("lists every catalog entry, setups included", () => {
    expect(listLibraryEntries().map((e) => e.key)).toEqual([
      "bug-repro",
      "error-root-cause",
      "ci-triage",
      "wayfinder",
      "web-repro-playwright",
      "jira-import",
      "github-import",
      "github-ci",
    ]);
  });

  test("cards come from the entry's metadata and example build", () => {
    expect(toLibraryEntryCard(entry("wayfinder"))).toMatchObject({
      key: "wayfinder",
      ref: "scarn/wayfinder",
      name: "Wayfinder",
      entry: { kind: "automation", key: "wayfinder" },
      stepCount: 4,
    });
    expect(toLibraryEntryCard(entry("web-repro-playwright")).entry).toEqual({
      kind: "pipeline",
      key: "web-repro-playwright",
    });
  });

  test("parameters are the entry's top-level options", () => {
    const repro = libraryEntryParameters(entry("web-repro-playwright"));
    expect(
      repro.map(({ key, label, type, required }) => ({
        key,
        label,
        type,
        required,
      })),
    ).toEqual([
      {
        key: "appAccessInstructions",
        label: "App access instructions",
        type: "textarea",
        required: true,
      },
      {
        key: "additionalInstructions",
        label: "Additional instructions",
        type: "textarea",
        required: false,
      },
    ]);
    const jira = libraryEntryParameters(entry("jira-import"));
    expect(jira.find((p) => p.key === "site")).toMatchObject({
      type: "text",
      required: true,
    });
    expect(jira.find((p) => p.key === "projectKeys")).toMatchObject({
      type: "json",
      required: true,
      placeholder: '["ABC"]',
    });
  });
});

describe("renderLibraryEntryModule", () => {
  test("builds the entry from @scarn/sdk/library under the base key", () => {
    const source = renderLibraryEntryModule(entry("web-repro-playwright"), {
      cliVersion: "1.2.3",
      baseKey: "repro",
      options: { appAccessInstructions: 'Use "admin" / `${pw}`' },
    });
    expect(source).toBe(
      [
        '// Created from the "scarn/web-repro-playwright" library entry (scarn 1.2.3).',
        'import * as scarnLibrary from "@scarn/sdk/library";',
        "",
        "const built = scarnLibrary.buildLibraryEntry(scarnLibrary.webReproPlaywrightEntry, {",
        '  baseKey: "repro",',
        "  options: {",
        '    "appAccessInstructions": "Use \\"admin\\" / `${pw}`"',
        "  },",
        "});",
        "",
        "export const [reproRun] = built.steps;",
        "export const pipeline = built.pipeline;",
        "export default pipeline;",
        "",
      ].join("\n"),
    );
  });

  test("throws on invalid options", () => {
    expect(() =>
      renderLibraryEntryModule(entry("web-repro-playwright"), {
        cliVersion: "0.0.0",
        options: {},
      }),
    ).toThrow(/appAccessInstructions/);
  });

  test("names exports after step keys", () => {
    expect(exportNameOf("wayfinder-2-plan")).toBe("wayfinder2Plan");
    expect(exportNameOf("2-plan")).toBe("_2Plan");
  });

  test("push collects every step the written module builds", async () => {
    const dir = makeBuilderDir();
    writeFileSync(
      join(dir, "wf.ts"),
      renderLibraryEntryModule(entry("wayfinder"), {
        cliVersion: "0.0.0",
        baseKey: "wf",
      }),
    );
    writeFileSync(
      join(dir, "repro.ts"),
      renderLibraryEntryModule(entry("web-repro-playwright"), {
        cliVersion: "0.0.0",
        baseKey: "repro",
      }),
    );
    const collected = await collectDefinitionsFromDirectory(dir);
    expect(collected.steps.map((step) => step.key).sort()).toEqual([
      "repro-run",
      "wf-grilling",
      "wf-plan",
      "wf-prototype",
      "wf-research",
    ]);
  }, 30_000);
});

describe("useLibraryEntry", () => {
  test("writes <base key>.ts, defaulting to the entry's base key", () => {
    const dir = makeBuilderDir();
    const result = useLibraryEntry(entry("wayfinder"), {
      builderDir: dir,
      cliVersion: "0.0.0",
      options: {},
      existing: NONE,
    });
    expect(result).toEqual({
      ok: true,
      file: "wayfinder.ts",
      entry: { kind: "automation", key: "wayfinder" },
    });
    expect(readFileSync(join(dir, "wayfinder.ts"), "utf8")).toContain(
      'baseKey: "wayfinder"',
    );
  });

  test("picks the next free base key when the default's keys are taken", () => {
    const dir = makeBuilderDir();
    writeFileSync(join(dir, "wayfinder.ts"), "");
    const conflicts = checkLibraryEntryConflicts(entry("wayfinder"), dir, {
      stepKeys: ["wayfinder-2-plan"],
      entryKeys: [],
    });
    expect(conflicts).toEqual({
      baseKeyTaken: true,
      takenStepKeys: [],
      nextBaseKey: "wayfinder-3",
    });
    const result = useLibraryEntry(entry("wayfinder"), {
      builderDir: dir,
      cliVersion: "0.0.0",
      options: {},
      existing: { stepKeys: ["wayfinder-2-plan"], entryKeys: [] },
    });
    expect(result).toMatchObject({ ok: true, file: "wayfinder-3.ts" });
  });

  test("refuses a picked base key whose keys are taken", () => {
    const dir = makeBuilderDir();
    const result = useLibraryEntry(entry("wayfinder"), {
      builderDir: dir,
      cliVersion: "0.0.0",
      baseKey: "plan",
      options: {},
      existing: { stepKeys: ["plan-research"], entryKeys: ["plan"] },
    });
    expect(result).toMatchObject({
      ok: false,
      reason: "keys-taken",
      takenKeys: ["plan", "plan-research"],
    });
    expect(readdirSync(dir)).toEqual(["node_modules"]);
  });

  test("refuses invalid options and base keys", () => {
    const dir = makeBuilderDir();
    for (const input of [
      { options: {} },
      { options: { appAccessInstructions: "x" }, baseKey: "Bad Key" },
    ]) {
      expect(
        useLibraryEntry(entry("web-repro-playwright"), {
          builderDir: dir,
          cliVersion: "0.0.0",
          existing: NONE,
          ...input,
        }),
      ).toMatchObject({ ok: false, reason: "invalid-options" });
    }
    expect(readdirSync(dir)).toEqual(["node_modules"]);
  });

  test("nextFreeBaseKey goes one past the highest suffix", () => {
    expect(nextFreeBaseKey("a", new Set())).toBe("a");
    expect(nextFreeBaseKey("a", new Set(["a", "a-4"]))).toBe("a-5");
  });
});

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stepSpecToUpsertBody } from "@scarn/sdk/steps";
import {
  buildLibraryEntry,
  libraryCatalog,
  libraryEntryRef,
  stepPackageFactory,
  type LibraryEntry,
} from "@scarn/sdk/library";
import {
  collectDefinitionsFromDirectory,
  PIPELINE_BUILDER_DIR,
} from "@scarn/sdk/push";
import { ScarnError } from "@scarn/sdk";
import { RenderError, renderLibrarySetup } from "../src/render/index";

const SDK_ROOT = resolve(
  dirname(fileURLToPath(import.meta.resolve("@scarn/sdk"))),
  "..",
);
const BASE_KEY = "rt";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A temp directory where `@scarn/sdk` resolves to the workspace SDK. */
function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "scarn-render-setup-test-"));
  dirs.push(dir);
  mkdirSync(join(dir, "node_modules", "@scarn"), { recursive: true });
  symlinkSync(SDK_ROOT, join(dir, "node_modules", "@scarn", "sdk"), "dir");
  return dir;
}

function render(entry: LibraryEntry) {
  return renderLibrarySetup({
    entryRef: libraryEntryRef(entry),
    resolvedVersion: "1.2.3",
    baseKey: BASE_KEY,
    options: entry.exampleOptions,
  });
}

describe("renderLibrarySetup", () => {
  test("renders one <base key>.ts file, deterministically", () => {
    const [entry] = libraryCatalog;
    if (entry === undefined) throw new Error("empty catalog");
    const first = render(entry);
    expect(first.files.map((file) => file.path)).toEqual(["rt.ts"]);
    expect(render(entry)).toEqual(first);
    expect(first.files[0]?.contents).toStartWith(
      `// Created from the "${libraryEntryRef(entry)}" library entry (scarn 1.2.3).\n`,
    );
  });

  test("RenderError is a ScarnError with a string code and its own name", () => {
    const error = new RenderError("bad");
    expect(error).toBeInstanceOf(ScarnError);
    expect(error.code).not.toBe("");
    expect(error.name).not.toBe("ScarnError");
  });

  test("throws a RenderError for an unknown entry ref", () => {
    expect(() =>
      renderLibrarySetup({
        entryRef: "scarn/nope",
        resolvedVersion: "0.0.0",
        baseKey: "rt",
        options: {},
      }),
    ).toThrow(RenderError);
  });

  for (const entry of libraryCatalog) {
    test(`${libraryEntryRef(entry)} round-trips through push collection`, async () => {
      const dir = makeDir();
      for (const file of render(entry).files) {
        writeFileSync(join(dir, file.path), file.contents);
      }
      const built = buildLibraryEntry(entry, {
        options: entry.exampleOptions,
        baseKey: BASE_KEY,
      });
      const collected = await collectDefinitionsFromDirectory(dir);

      expect(collected.steps.map((step) => step.key).sort()).toEqual(
        built.steps.map((step) => step.key).sort(),
      );
      for (const builtStep of built.steps) {
        const collectedStep = collected.steps.find(
          (step) => step.key === builtStep.key,
        );
        if (collectedStep === undefined) throw new Error(builtStep.key);
        const collectedBody = stepSpecToUpsertBody(collectedStep);
        const builtBody = stepSpecToUpsertBody(builtStep);
        expect({ ...collectedBody, entrypointJson: null }).toEqual({
          ...builtBody,
          entrypointJson: null,
        });
        if (builtStep.kind === "code") {
          expect(collectedBody.entrypointJson).toEqual({
            sourceFile: join(PIPELINE_BUILDER_DIR, `${BASE_KEY}.ts`),
          });
        }
      }

      const mod = (await import(
        pathToFileURL(join(dir, `${BASE_KEY}.ts`)).href
      )) as Record<string, unknown>;
      expect(mod["default"]).toBe(mod[built.pipeline ? "pipeline" : "automation"]);
      expect("pipeline" in mod).toBe(built.pipeline !== undefined);
      expect("automation" in mod).toBe(built.automation !== undefined);
      const exportedSteps = Object.values(mod).filter((value) =>
        built.steps.some(
          (step) =>
            (value as { key?: unknown } | null)?.key === step.key &&
            value !== mod["default"],
        ),
      );
      for (const builtStep of built.steps) {
        const exported = exportedSteps.find(
          (value) => (value as { key: string }).key === builtStep.key,
        );
        expect(stepPackageFactory(exported)).toEqual(
          stepPackageFactory(builtStep),
        );
        if (builtStep.kind === "code") {
          expect(stepPackageFactory(exported)).toBeDefined();
        }
      }
    }, 30_000);
  }
});

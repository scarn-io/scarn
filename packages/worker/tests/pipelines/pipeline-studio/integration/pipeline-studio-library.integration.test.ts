/**
 * The studio server's library endpoints, against a real `Bun.serve` and a
 * temp builder directory whose `node_modules` is the worker's own, so the
 * entry previews and the snapshots behind the conflict checks run real bun
 * builds.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  runPipelineStudioServer,
  type PipelineStudioServerHandle,
} from "../../../../src/pipelines/pipeline-studio/application/run-pipeline-studio-server";
import type { LibraryEntryCard } from "../../../../src/pipelines/library-entries/application/list-library-entries";
import type { LibraryEntryPreview } from "../../../../src/pipelines/library-entries/application/build-library-entry-preview";
import type { LibraryEntryConflicts } from "../../../../src/pipelines/library-entries/application/use-library-entry";

const WORKER_NODE_MODULES = resolve(
  import.meta.dir,
  "../../../../node_modules",
);
const INDEX_HTML = "<!doctype html><title>studio</title>";

type Studio = {
  handle: PipelineStudioServerHandle;
  builderDir: string;
  cleanup(): Promise<void>;
};

async function startStudio(): Promise<Studio> {
  const builderDir = mkdtempSync(join(tmpdir(), "scarn-studio-library-"));
  symlinkSync(WORKER_NODE_MODULES, join(builderDir, "node_modules"), "dir");
  writeFileSync(join(builderDir, "bun.lock"), "");
  const staticDir = mkdtempSync(join(tmpdir(), "scarn-studio-static-"));
  writeFileSync(join(staticDir, "index.html"), INDEX_HTML);
  writeFileSync(join(staticDir, "main.js"), "console.log('studio');");
  const handle = await runPipelineStudioServer({
    builderDir,
    cliVersion: "9.9.9",
    staticDir,
  });
  return {
    handle,
    builderDir,
    cleanup: async () => {
      await handle.close();
      rmSync(builderDir, { recursive: true, force: true });
      rmSync(staticDir, { recursive: true, force: true });
    },
  };
}

function useEntry(
  studio: Studio,
  key: string,
  body: object,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(`${studio.handle.url}/api/library/${key}/use`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: studio.handle.url,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function pipelineDocument(key: string): string {
  return JSON.stringify({
    schemaVersion: 1,
    key,
    title: key,
    start: { to: "done" },
    nodes: { done: { kind: "succeed" } },
  });
}

type EntryDetail = LibraryEntryCard & {
  descriptionMarkdown: string;
  stepKeys: string[];
  preview: LibraryEntryPreview;
  conflicts: LibraryEntryConflicts;
};

const WAYFINDER_STEPS = [
  "wayfinder-plan",
  "wayfinder-research",
  "wayfinder-prototype",
  "wayfinder-grilling",
];

describe("pipeline studio library endpoints", () => {
  let studio: Studio;

  beforeAll(async () => {
    studio = await startStudio();
  });

  afterAll(async () => {
    await studio.cleanup();
  });

  test("GET /api/library lists every writable entry's card", async () => {
    const response = await fetch(`${studio.handle.url}/api/library`);
    expect(response.status).toBe(200);
    const cards = (await response.json()) as (LibraryEntryCard & {
      conflicts: LibraryEntryConflicts;
    })[];
    const wayfinder = cards.find((card) => card.key === "wayfinder");
    expect(wayfinder).toMatchObject({
      name: "Wayfinder",
      entry: { kind: "automation", key: "wayfinder" },
      stepCount: 4,
      conflicts: {
        baseKeyTaken: false,
        takenStepKeys: [],
        nextBaseKey: "wayfinder",
      },
    });
    expect(Object.keys(wayfinder ?? {}).sort()).toEqual([
      "conflicts",
      "entry",
      "key",
      "name",
      "parameters",
      "pitch",
      "ref",
      "stepCount",
      "tags",
    ]);
    expect(cards.map((card) => card.key)).toContain("web-repro-playwright");
  });

  test("GET /api/library/:key returns the detail, a built preview and conflicts", async () => {
    const response = await fetch(
      `${studio.handle.url}/api/library/wayfinder`,
    );
    expect(response.status).toBe(200);
    const detail = (await response.json()) as EntryDetail;

    expect(detail.stepKeys).toEqual(WAYFINDER_STEPS);
    expect(detail.entry).toEqual({ kind: "automation", key: "wayfinder" });
    expect(detail.descriptionMarkdown).toContain("Wayfinder");
    expect(detail.preview.errors).toEqual([]);

    expect(detail.preview.pipeline).toBeNull();
    expect(detail.preview.steps.map((step) => step.key)).toEqual(
      detail.stepKeys,
    );
    const plan = detail.preview.steps.find((step) => step.key === "wayfinder-plan");
    expect(plan?.turns).toBeNull();
    expect(
      detail.preview.steps.find((step) => step.key === "wayfinder-grilling")?.turns,
    ).toEqual({ until: "finished", max: 30 });
    expect(plan?.grants).toEqual([
      { resource: "workItem", action: "read", scope: "self" },
      { resource: "workItem", action: "update", scope: "self" },
      {
        resource: "workItem",
        action: "create",
        scope: "children",
        labels: [
          "wayfinder:research",
          "wayfinder:prototype",
          "wayfinder:grilling",
          "wayfinder:task",
        ],
      },
      { resource: "workItem", action: "close", scope: "self" },
    ]);
    expect(plan?.repo).toEqual({ mode: "readOnly" });
    expect(plan?.prompt).toBeTruthy();

    expect(detail.conflicts).toEqual({
      baseKeyTaken: false,
      takenStepKeys: [],
      nextBaseKey: "wayfinder",
    });
  }, 60_000);

  test("GET /api/library/:key is 404 for an unknown entry", async () => {
    const response = await fetch(`${studio.handle.url}/api/library/nope`);
    expect(response.status).toBe(404);
  });

  test("POST use writes the module, then numbers the next use's base key", async () => {
    const first = await useEntry(studio, "wayfinder", {
      options: { planningGuidance: 'Keep it "small" `${x}`' },
    });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({
      file: "wayfinder.ts",
      entry: { kind: "automation", key: "wayfinder" },
    });
    const written = readFileSync(
      join(studio.builderDir, "wayfinder.ts"),
      "utf8",
    );
    expect(written).toContain(
      '"scarn/wayfinder" library entry (scarn 9.9.9)',
    );
    expect(written).toContain(
      `"planningGuidance": ${JSON.stringify('Keep it "small" `${x}`')}`,
    );

    const detail = (await (
      await fetch(`${studio.handle.url}/api/library/wayfinder`)
    ).json()) as EntryDetail;
    expect(detail.conflicts).toMatchObject({
      baseKeyTaken: true,
      nextBaseKey: "wayfinder-2",
    });

    const second = await useEntry(studio, "wayfinder", { options: {} });
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ file: "wayfinder-2.ts" });
  }, 60_000);

  test("POST use refuses a picked base key whose keys are taken", async () => {
    const response = await useEntry(studio, "wayfinder", {
      baseKey: "wayfinder",
      options: {},
    });
    expect(response.status).toBe(409);
    const body = (await response.json()) as { takenKeys: string[] };
    expect(body.takenKeys).toEqual(["wayfinder", ...WAYFINDER_STEPS]);
    expect(existsSync(join(studio.builderDir, "wayfinder-3.ts"))).toBe(false);
  }, 60_000);

  test("POST use writes under a picked base key past the highest taken suffix", async () => {
    writeFileSync(
      join(studio.builderDir, "web-repro-playwright.json"),
      pipelineDocument("web-repro-playwright"),
    );
    writeFileSync(
      join(studio.builderDir, "web-repro-playwright-3.json"),
      pipelineDocument("web-repro-playwright-3"),
    );
    const response = await useEntry(studio, "web-repro-playwright", {
      options: { appAccessInstructions: "Open http://localhost" },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      file: "web-repro-playwright-4.ts",
      entry: { kind: "pipeline", key: "web-repro-playwright-4" },
    });

    const picked = await useEntry(studio, "web-repro-playwright", {
      baseKey: "repro",
      options: { appAccessInstructions: "Open http://localhost" },
    });
    expect(await picked.json()).toEqual({
      file: "repro.ts",
      entry: { kind: "pipeline", key: "repro" },
    });
    expect(
      readFileSync(join(studio.builderDir, "repro.ts"), "utf8"),
    ).toContain('baseKey: "repro",');
  }, 60_000);

  test("POST use is 422 for invalid options or base key", async () => {
    const missing = await useEntry(studio, "web-repro-playwright", {
      options: {},
    });
    expect(missing.status).toBe(422);
    const { error } = (await missing.json()) as { error: string };
    expect(error).toContain("appAccessInstructions");

    const badKey = await useEntry(studio, "web-repro-playwright", {
      baseKey: "Not OK",
      options: { appAccessInstructions: "x" },
    });
    expect(badKey.status).toBe(422);
  }, 30_000);

  test("POST use rejects a foreign or missing Origin and a non-JSON body", async () => {
    const foreign = await useEntry(
      studio,
      "wayfinder",
      {},
      { Origin: "http://evil.example" },
    );
    expect(foreign.status).toBe(403);

    const noOrigin = await fetch(
      `${studio.handle.url}/api/library/wayfinder/use`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      },
    );
    expect(noOrigin.status).toBe(403);

    const formPost = await fetch(
      `${studio.handle.url}/api/library/wayfinder/use`,
      {
        method: "POST",
        headers: {
          "Content-Type": "text/plain",
          Origin: studio.handle.url,
        },
        body: "{}",
      },
    );
    expect(formPost.status).toBe(415);
  });

  test("serves index.html for client-side routes, but not for /api or asset paths", async () => {
    const route = await fetch(`${studio.handle.url}/library/wayfinder`);
    expect(route.status).toBe(200);
    expect(route.headers.get("content-type")).toContain("text/html");
    expect(await route.text()).toBe(INDEX_HTML);

    const asset = await fetch(`${studio.handle.url}/main.js`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get("content-type")).toContain("javascript");

    const missingAsset = await fetch(`${studio.handle.url}/missing.js`);
    expect(missingAsset.status).toBe(404);

    const api = await fetch(`${studio.handle.url}/api/nope`);
    expect(api.status).toBe(404);
    expect(api.headers.get("content-type")).toContain("application/json");
  });
});

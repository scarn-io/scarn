import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pushFromDirectory } from "../src/push/push-from-directory";
import {
  BASE_URL,
  makeMockFetch,
  type CapturedRequest,
  viaGlobalFetch,
} from "./push-from-directory-fixtures";

// The server numbers step versions: the SDK's `version` field is deprecated,
// still accepted, warned about once per step, and never sent.
describe("pushFromDirectory with the deprecated step version", () => {
  const previousFetch = globalThis.fetch;
  const stepsEntry = JSON.stringify(
    new URL("../src/definitions/steps/index.ts", import.meta.url).href,
  );

  afterAll(() => {
    globalThis.fetch = previousFetch;
  });

  const pushSteps = async (source: string) => {
    const stepDir = mkdtempSync(join(tmpdir(), "scarn-pfd-version-"));
    const requests: CapturedRequest[] = [];
    globalThis.fetch = makeMockFetch(requests);
    try {
      writeFileSync(join(stepDir, "steps.js"), source);
      const lines: string[] = [];
      const push = () =>
        pushFromDirectory(stepDir, {
          baseUrl: BASE_URL,
          projectId: "proj-v",
          fetch: viaGlobalFetch,
          log: (line) => lines.push(line),
        });
      await push();
      await push();
      return { lines, requests };
    } finally {
      rmSync(stepDir, { recursive: true, force: true });
    }
  };

  test("a step that sets version still pushes, without it, and warns once per push", async () => {
    const { lines, requests } = await pushSteps(`
import { defineStep } from ${stepsEntry};
export const step = defineStep({ key: "legacy", name: "Legacy", version: 7, agentPrompt: "Go." });
`);
    const warning =
      '⚠ step legacy: "version" is deprecated and ignored; the server numbers step versions';
    expect(lines.filter((line) => line === warning)).toHaveLength(2);
    const upserts = requests.filter(
      (r) => r.method === "PUT" && r.url.endsWith("/api/step-definitions"),
    );
    expect(upserts).toHaveLength(2);
    for (const upsert of upserts) {
      expect(upsert.body).not.toHaveProperty("version");
    }
    expect(lines).toContain("✓ step legacy v1 → upserted");
  });

  test("a step without version gets no warning and logs the server's version", async () => {
    const { lines } = await pushSteps(`
import { defineStep } from ${stepsEntry};
export const step = defineStep({ key: "fresh", name: "Fresh", agentPrompt: "Go." });
`);
    expect(lines.some((line) => line.includes("deprecated"))).toBe(false);
    expect(lines).toContain("✓ step fresh v1 → upserted");
    expect(lines).toContain("✓ step fresh v2 → upserted");
  });
});

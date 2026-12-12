import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pushFromDirectory } from "../src/push/push-from-directory";
import {
  BASE_URL,
  makeMockFetch,
  PIPELINE_DOCUMENT,
  STEP_A_JS,
  type CapturedRequest,
  viaGlobalFetch,
} from "./push-from-directory-fixtures";

// A push takes over keys a setup owns (setups-and-library decision 17) and
// says so once per key, the push that took it.
describe("pushFromDirectory taking keys over from a setup", () => {
  const previousFetch = globalThis.fetch;

  afterAll(() => {
    globalThis.fetch = previousFetch;
  });

  test("logs each key a push takes over, naming the setup", async () => {
    const dir = mkdtempSync(join(tmpdir(), "scarn-pfd-takeover-"));
    const requests: CapturedRequest[] = [];
    globalThis.fetch = makeMockFetch(requests, {
      setupOwnedKeys: {
        "step-a": "jira-import",
        triage: "jira-import",
        "jira-import": "jira-import",
      },
    });
    try {
      writeFileSync(join(dir, "steps.js"), STEP_A_JS);
      writeFileSync(
        join(dir, "triage.json"),
        JSON.stringify(PIPELINE_DOCUMENT("triage", "Triage")),
      );
      writeFileSync(
        join(dir, "jira-import.json"),
        JSON.stringify({
          kind: "automation",
          schemaVersion: 1,
          key: "jira-import",
          title: "Jira import",
          scope: "project",
          rules: [],
        }),
      );
      const push = async () => {
        const lines: string[] = [];
        await pushFromDirectory(dir, {
          baseUrl: BASE_URL,
          projectId: "proj-takeover",
          fetch: viaGlobalFetch,
          log: (line) => lines.push(line),
        });
        return lines.filter((line) => line.includes("setup \""));
      };

      expect(await push()).toEqual([
        'step-a: now source-controlled (was setup "jira-import")',
        'jira-import: now source-controlled (was setup "jira-import")',
      ]);
      expect(await push()).toEqual([
        'triage: now source-controlled (was setup "jira-import")',
        'setup "jira-import" graduated: everything it owned is now in git',
      ]);
      expect(await push()).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

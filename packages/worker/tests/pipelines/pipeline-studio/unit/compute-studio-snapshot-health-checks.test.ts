import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { computeStudioSnapshot } from "../../../../src/pipelines/pipeline-studio/application/compute-studio-snapshot";

const WORKER_NODE_MODULES = resolve(
  import.meta.dir,
  "../../../../node_modules",
);

const STEPS = `import { defineStep } from "@scarn/sdk/steps";

export const badCheck = defineStep({
  key: "bad-check",
  name: "Bad check",
  healthChecks: [{ kind: "cli", command: [], timeoutSeconds: 0 }],
  agentPrompt: "go",
});
`;

describe("computeStudioSnapshot — health-check formats", () => {
  test("reports the health-check format problems the server would", async () => {
    const dir = mkdtempSync(join(tmpdir(), "scarn-studio-health-test-"));
    symlinkSync(WORKER_NODE_MODULES, join(dir, "node_modules"), "dir");
    writeFileSync(join(dir, "bun.lock"), "");
    writeFileSync(join(dir, "steps.ts"), STEPS);
    try {
      const snapshot = await computeStudioSnapshot(dir);
      if (snapshot.status !== "ok") throw new Error(snapshot.message);
      const joined = snapshot.validationIssues
        .map((issue) => `${issue.code}: ${issue.message}`)
        .join("\n");
      expect(joined).toMatch(
        /^health-check: Step "bad-check" health check #1 timeoutSeconds: /m,
      );
      expect(joined).toMatch(
        /^health-check: Step "bad-check" health check #1 command: /m,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);
});

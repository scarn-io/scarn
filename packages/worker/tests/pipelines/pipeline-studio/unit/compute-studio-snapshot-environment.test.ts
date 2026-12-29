import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { computeStudioSnapshot } from "../../../../src/pipelines/pipeline-studio/application/compute-studio-snapshot";

const WORKER_NODE_MODULES = resolve(
  import.meta.dir,
  "../../../../node_modules",
);

const STEPS = `import { Env, Runtime, defineStep } from "@scarn/sdk/steps";

export const badImage = defineStep({
  key: "bad-image",
  name: "Bad image",
  environment: {
    runtime: Runtime.image("Bad Ref"),
    vars: { SCARN_X: "1" },
  },
  agentPrompt: "go",
});

export const badName = defineStep({
  key: "bad-name",
  name: "Bad name",
  environment: "Not_A_Name",
  agentPrompt: "go",
});
`;

describe("computeStudioSnapshot — environment formats", () => {
  test("reports the environment format problems the server would", async () => {
    const dir = mkdtempSync(join(tmpdir(), "scarn-studio-env-test-"));
    symlinkSync(WORKER_NODE_MODULES, join(dir, "node_modules"), "dir");
    writeFileSync(join(dir, "bun.lock"), "");
    writeFileSync(join(dir, "steps.ts"), STEPS);
    try {
      const snapshot = await computeStudioSnapshot(dir);
      if (snapshot.status !== "ok") throw new Error(snapshot.message);
      const messages = snapshot.validationIssues.map(
        (issue) => `${issue.code}: ${issue.message}`,
      );
      const joined = messages.join("\n");
      expect(joined).toMatch(
        /^runtime: Step "bad-image" environment\.runtime\.ref: /m,
      );
      expect(joined).toMatch(
        /^env-var: Step "bad-image" env var #1 \("SCARN_X"\) name: is reserved/m,
      );
      expect(joined).toMatch(/^runtime: Step "bad-name" environment\.name: /m);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);
});

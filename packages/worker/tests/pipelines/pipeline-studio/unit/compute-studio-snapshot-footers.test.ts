import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { computeStudioSnapshot } from "../../../../src/pipelines/pipeline-studio/application/compute-studio-snapshot";

const WORKER_NODE_MODULES = resolve(
  import.meta.dir,
  "../../../../node_modules",
);

const STEPS = `import { codeStep } from "@scarn/sdk/definitions/steps";
import { playwright } from "@scarn/sdk/connectors";

export const check = codeStep({
  key: "check",
  name: "Check",
  connectors: { playwright },
  fn: () => ({}),
});
`;

const PIPELINE = JSON.stringify({
  schemaVersion: 1,
  key: "check-it",
  start: { to: "check" },
  nodes: {
    check: {
      kind: "step",
      step: "check",
      next: { routes: [{ to: "approve" }] },
    },
    approve: {
      kind: "wait",
      for: "decision",
      actions: [{ key: "approve", label: "Approve", body: "optional" }],
      next: { routes: [{ to: "done" }] },
    },
    done: { kind: "succeed" },
  },
});

describe("computeStudioSnapshot — card footers", () => {
  test("step nodes carry footers that survive the SSE JSON; waits and ends none", async () => {
    const dir = mkdtempSync(join(tmpdir(), "scarn-studio-footers-test-"));
    symlinkSync(WORKER_NODE_MODULES, join(dir, "node_modules"), "dir");
    writeFileSync(join(dir, "bun.lock"), "");
    writeFileSync(join(dir, "steps.ts"), STEPS);
    writeFileSync(join(dir, "check-it.json"), PIPELINE);
    try {
      const snapshot = await computeStudioSnapshot(dir);
      if (snapshot.status !== "ok") throw new Error(snapshot.message);
      const wire = JSON.parse(JSON.stringify(snapshot)) as typeof snapshot;
      const nodes = new Map(
        wire.pipelines[0]?.nodes.map((node) => [node.id, node.data]),
      );

      const check = nodes.get("check")?.footer;
      expect(check?.lead?.text).toBe("managed");
      expect(check?.items.map((item) => item.label)).toEqual(["Playwright"]);
      expect(check?.items[0]?.icon).toHaveProperty("path");
      expect(nodes.get("approve")?.footer).toBeNull();
      expect(nodes.get("done")?.footer).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);
});

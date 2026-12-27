import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { collectDefinitionsFromDirectory } from "../src/push/collect-definitions";

describe("push", () => {
  const ENVIRONMENTS_ENTRY = JSON.stringify(
    new URL("../src/definitions/environments/index.ts", import.meta.url).href,
  );
  const STEPS_ENTRY = JSON.stringify(
    new URL("../src/definitions/steps/index.ts", import.meta.url).href,
  );
  const ZOD_ENTRY = JSON.stringify(
    pathToFileURL(Bun.resolveSync("zod", import.meta.dir)).href,
  );

  test("the collected environment content carries inputsSchemaJson", async () => {
    const dir = mkdtempSync(join(tmpdir(), "scarn-env-inputs-"));
    try {
      writeFileSync(
        join(dir, "steps.js"),
        `
import { z } from ${ZOD_ENTRY};
import { defineEnvironment } from ${ENVIRONMENTS_ENTRY};
import { defineStep } from ${STEPS_ENTRY};
const env = defineEnvironment({
  name: "browser",
  inputs: z.object({ appUrl: z.string() }),
  vars: ({ inputs }) => ({ APP_URL: inputs.appUrl }),
});
export const step = defineStep({
  key: "s",
  name: "S",
  environment: env.with({ appUrl: "https://x.example" }),
  agentPrompt: "go",
});
`,
      );
      const collected = await collectDefinitionsFromDirectory(dir);
      expect(collected.environments).toHaveLength(1);
      expect(collected.environments[0]?.content.inputsSchemaJson).toEqual({
        type: "object",
        properties: { appUrl: { type: "string" } },
        required: ["appUrl"],
        additionalProperties: false,
      });
      expect(collected.steps[0]?.environment).toEqual({
        kind: "named",
        name: "browser",
        inputs: { appUrl: "https://x.example" },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  collectDefinitionsFromDirectory,
  collectDefinitionsFromDirectoryTolerant,
} from "../src/push/collect-definitions";

const CONNECTORS = JSON.stringify(
  new URL("../src/connectors/index.ts", import.meta.url).href,
);
const STEPS = JSON.stringify(
  new URL("../src/steps/index.ts", import.meta.url).href,
);
const PIPELINES = JSON.stringify(
  new URL("../src/pipelines/index.ts", import.meta.url).href,
);
const LIBRARY_JIRA = JSON.stringify(
  new URL("../src/library/jira/index.ts", import.meta.url).href,
);

const ACME_JS = `
import { defineConnector, Mcp } from ${CONNECTORS};
import { Env } from ${STEPS};
export const acme = defineConnector({
  id: "acme", label: "Acme", description: "Acme incidents.",
  backend: Mcp.local(["acme-mcp"], {
    environment: { ACME_TEAM: Env.secret("ACME_TEAM") },
  }),
  healthChecks: { ping: { tool: "ping" } },
});
`;

let dir: string;

function write(files: Record<string, string>): string {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "scarn-collect-conn-")));
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), content);
  }
  return dir;
}

async function collectionError(path: string): Promise<string> {
  try {
    await collectDefinitionsFromDirectory(path);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
}

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("collectDefinitionsFromDirectory — project connectors", () => {
  test("collects an exported connector as its definition, without tools", async () => {
    const collected = await collectDefinitionsFromDirectory(
      write({ "connectors.js": ACME_JS }),
    );
    expect(collected.connectors).toEqual([
      {
        id: "acme",
        sourceFile: "connectors.js",
        definition: {
          id: "acme",
          label: "Acme",
          description: "Acme incidents.",
          options: [],
          backend: {
            type: "mcp-local",
            command: ["acme-mcp"],
            environment: {
              ACME_TEAM: {
                kind: "secret",
                secretName: "ACME_TEAM",
                applies: "agent",
              },
            },
          },
          healthChecks: [{ name: "ping", tool: "ping" }],
        },
      },
    ]);
  });

  test("collects a connector only a step mounts, and one only a pipeline's step mounts", async () => {
    const collected = await collectDefinitionsFromDirectory(
      write({
        "steps.js": `
import { defineConnector, Mcp } from ${CONNECTORS};
import { defineStep } from ${STEPS};
const tooly = defineConnector({
  id: "tooly", label: "Tooly", description: "Tools.", backend: Mcp.ref("tooly"),
});
export const useTooly = defineStep({
  key: "use-tooly", name: "Use tooly", agentPrompt: "Go", connectors: { tooly },
});
`,
        "pipeline.js": `
import { defineConnector, Mcp } from ${CONNECTORS};
import { defineStep } from ${STEPS};
import { definePipeline } from ${PIPELINES};
const inline = defineConnector({
  id: "inline", label: "Inline", description: "Inline.", backend: Mcp.ref("inline"),
});
const step = defineStep({
  key: "inline-step", name: "Inline step", agentPrompt: "Go", connectors: { inline },
});
export default definePipeline({ key: "p", start: step({}), flow: [] });
`,
      }),
    );
    expect(collected.connectors.map((c) => [c.id, c.sourceFile])).toEqual([
      ["tooly", "steps.js"],
      ["inline", "pipeline.js"],
    ]);
  });

  test("dedupes one connector exported, re-exported and mounted with different checks", async () => {
    const collected = await collectDefinitionsFromDirectory(
      write({
        "connectors.js": `${ACME_JS}\nexport const acmeAgain = acme;\n`,
        "steps.js": `
import { defineStep } from ${STEPS};
import { acme } from "./connectors.js";
export const quiet = defineStep({
  key: "quiet", name: "Quiet", agentPrompt: "Go",
  connectors: { acme: acme.disableCheck("ping") },
});
`,
      }),
    );
    expect(collected.connectors.map((c) => [c.id, c.sourceFile])).toEqual([
      ["acme", "connectors.js"],
    ]);
    expect(collected.connectors[0]?.definition.healthChecks).toEqual([
      { name: "ping", tool: "ping" },
    ]);
  });

  test("dedupes two separately defined connectors with equal definitions", async () => {
    const collected = await collectDefinitionsFromDirectory(
      write({ "one.js": ACME_JS, "two.js": ACME_JS }),
    );
    expect(collected.connectors.map((c) => c.sourceFile)).toEqual(["one.js"]);
  });

  test("throws on two different connectors with one id, naming both files", async () => {
    const message = await collectionError(
      write({
        "one.js": ACME_JS,
        "two.js": ACME_JS.replace("Acme incidents.", "Other."),
      }),
    );
    expect(message).toContain(
      'Connector "acme" is defined twice with different definitions',
    );
    expect(message).toContain("one.js");
    expect(message).toContain("two.js");
  });

  test("throws CONNECTOR_ID_RESERVED for a catalog id, naming the import", async () => {
    const message = await collectionError(
      write({
        "connectors.js": `
import { defineConnector, Mcp } from ${CONNECTORS};
export const mine = defineConnector({
  id: "cloudflare-observability", label: "Mine", description: "Mine.",
  backend: Mcp.ref("mine"),
});
`,
      }),
    );
    expect(message).toContain("CONNECTOR_ID_RESERVED");
    expect(message).toContain("connectors.js");
    expect(message).toContain(
      'import { cloudflareObservability } from "@scarn/sdk/connectors"',
    );
  });

  test("throws CONNECTOR_EVENTS_UNSUPPORTED for a project connector with events", async () => {
    const message = await collectionError(
      write({
        "connectors.js": `
import { defineConnector, Mcp } from ${CONNECTORS};
export const mine = defineConnector({
  id: "mine", label: "Mine", description: "Mine.",
  backend: Mcp.ref("mine"),
  events: { issues: "integrations.github.issues" },
});
`,
      }),
    );
    expect(message).toContain("CONNECTOR_EVENTS_UNSUPPORTED");
    expect(message).toContain("connectors.js");
  });

  test("leaves out catalog connectors, derived ones and library connectors", async () => {
    const collected = await collectDefinitionsFromDirectory(
      write({
        "steps.js": `
import { datadog, playwright } from ${CONNECTORS};
import { defineStep } from ${STEPS};
import { jiraIssueImport } from ${LIBRARY_JIRA};
export { datadog };
export const quietPlaywright = playwright.disableAllChecks();
export const watch = defineStep({
  key: "watch", name: "Watch", agentPrompt: "Go",
  connectors: { datadog: datadog.disableAllChecks(), browser: quietPlaywright },
});
export const importJira = jiraIssueImport({
  key: "import-jira", site: "https://acme.atlassian.net", projectKeys: ["OPS"],
  auth: { type: "oauth" },
});
`,
      }),
    );
    expect(collected.steps.map((s) => s.key).sort()).toEqual([
      "import-jira",
      "watch",
    ]);
    expect(collected.connectors).toEqual([]);
  });

  test("the tolerant collector records a reserved id as a broken file", async () => {
    const collected = await collectDefinitionsFromDirectoryTolerant(
      write({
        "connectors.js": `
import { defineConnector, Mcp } from ${CONNECTORS};
export const mine = defineConnector({
  id: "datadog", label: "Mine", description: "Mine.", backend: Mcp.ref("mine"),
});
`,
        "ok.js": ACME_JS,
      }),
    );
    expect(collected.connectors.map((c) => c.id)).toEqual(["acme"]);
    expect(collected.brokenPipelines.map((b) => b.key)).toEqual(["connectors"]);
    expect(collected.brokenPipelines[0]?.message).toContain("datadog");
  });
});

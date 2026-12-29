import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { AuthoringError } from "../src/pipelines/errors";
import { pushFromDirectory } from "../src/push/push-from-directory";
import { DefinitionsInvalidError } from "../src/push/validate-definitions";
import {
  BASE_URL,
  BRANCH_GROUP_JS,
  FRONTEND_ENVIRONMENT_JS,
  PIPELINE_DOCUMENT,
  STEP_A_JS,
  makeMockFetch,
  type CapturedRequest,
  viaGlobalFetch,
} from "./push-from-directory-fixtures";
import {
  isWrite,
  type DefinitionIssue,
} from "./push-from-directory-validate-mock";

const FILES = {
  "environments.js": FRONTEND_ENVIRONMENT_JS,
  "concurrency.js": BRANCH_GROUP_JS,
  "steps.js": STEP_A_JS,
  "triage.json": JSON.stringify(PIPELINE_DOCUMENT("triage", "Triage")),
};

const run = async (validateIssues: readonly DefinitionIssue[]) => {
  const root = mkdtempSync(join(tmpdir(), "scarn-pfd-validate-"));
  const dir = join(root, ".scarn/pipeline-builder");
  mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(FILES)) {
    writeFileSync(join(dir, name), content);
  }
  const requests: CapturedRequest[] = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = makeMockFetch(requests, { validateIssues });
  try {
    let error: unknown;
    try {
      await pushFromDirectory(relative(process.cwd(), dir), {
        baseUrl: BASE_URL,
        projectId: "proj-validate",
        fetch: viaGlobalFetch,
        log: () => undefined,
        git: {},
      });
    } catch (caught) {
      error = caught;
    }
    return { error, requests };
  } finally {
    globalThis.fetch = previousFetch;
    rmSync(root, { recursive: true, force: true });
  }
};

const validateRequests = (requests: readonly CapturedRequest[]) =>
  requests.filter((r) => r.url.endsWith("/definitions/validate"));

describe("pushFromDirectory server validation", () => {
  test("sends every definition in its publish body, once, before any write", async () => {
    const { error, requests } = await run([]);
    expect(error).toBeUndefined();
    const sent = validateRequests(requests);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.method).toBe("POST");
    expect(requests.indexOf(sent[0] as CapturedRequest)).toBe(0);
    expect(sent[0]?.body).toMatchObject({
      environments: [{ name: "frontend" }],
      concurrencyGroups: [{ key: "branch", content: { max: 1, waiting: 5 } }],
      connectors: [],
      steps: [{ key: "step-a", name: "Step A", kind: "user_defined" }],
      pipelines: [
        { key: "triage", document: PIPELINE_DOCUMENT("triage", "Triage") },
      ],
      automations: [],
    });
    expect(requests.filter(isWrite).length).toBeGreaterThan(0);
  });

  test.each<[string, DefinitionIssue, string]>([
    [
      "an environment",
      {
        kind: "environment",
        key: "frontend",
        path: "/content/runtime",
        code: "ENVIRONMENT_CONTENT_INVALID",
        message: "Invalid runtime",
      },
      "environments.js",
    ],
    [
      "a concurrency group",
      {
        kind: "concurrencyGroup",
        key: "branch",
        path: "/content/max",
        code: "CONCURRENCY_GROUP_INVALID",
        message: "Too big",
      },
      "concurrency.js",
    ],
    [
      "a step",
      {
        kind: "step",
        key: "step-a",
        path: "/prompt",
        code: "STEP_INVALID",
        message: "Required",
      },
      "steps.js",
    ],
    [
      "a step without a key",
      {
        kind: "step",
        key: "#0",
        path: "/key",
        code: "STEP_INVALID",
        message: "Required",
      },
      "steps.js",
    ],
    [
      "a pipeline",
      {
        kind: "pipeline",
        key: "triage",
        path: "/document/nodes/a/step",
        code: "PIPELINE_STEP_NOT_FOUND",
        message: "Unknown step",
      },
      "triage.json",
    ],
  ])(
    "throws for one bad definition in %s, naming its file, and writes nothing",
    async (_what, issue, file) => {
      const { error, requests } = await run([issue]);
      expect(error).toBeInstanceOf(DefinitionsInvalidError);
      expect(error).toBeInstanceOf(AuthoringError);
      const invalid = error as DefinitionsInvalidError;
      expect(invalid.code).toBe("DEFINITIONS_INVALID");
      expect(invalid.issues).toHaveLength(1);
      const [only] = invalid.issues;
      expect(only).toBeInstanceOf(AuthoringError);
      expect(only).toMatchObject({
        code: "DEFINITION_INVALID",
        kind: issue.kind,
        key: issue.key,
        file,
        path: issue.path,
        serverCode: issue.code,
      });
      expect(invalid.message).toContain(
        `${file}: ${issue.path}: ${issue.code}: ${issue.message}`,
      );
      expect(validateRequests(requests)).toHaveLength(1);
      expect(requests.filter(isWrite)).toEqual([]);
    },
  );

  test("reports every issue in one error", async () => {
    const { error } = await run([
      {
        kind: "step",
        key: "step-a",
        path: "",
        code: "STEP_INVALID",
        message: "Bad",
      },
      {
        kind: "pipeline",
        key: "triage",
        path: "/document",
        code: "PIPELINE_INVALID",
        message: "Bad",
      },
    ]);
    const invalid = error as DefinitionsInvalidError;
    expect(invalid.issues.map((issue) => issue.file)).toEqual([
      "steps.js",
      "triage.json",
    ]);
    expect(invalid.message).toContain("steps.js: /: STEP_INVALID: Bad");
    expect(invalid.message).toContain(
      "triage.json: /document: PIPELINE_INVALID: Bad",
    );
  });
});

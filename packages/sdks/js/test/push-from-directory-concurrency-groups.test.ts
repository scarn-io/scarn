import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pushFromDirectory } from "../src/push/push-from-directory";
import {
  BASE_URL,
  BRANCH_GROUP_JS,
  CONFLICTING_BRANCH_JS,
  FRONTEND_ENVIRONMENT_JS,
  GROUP_STEPS_JS,
  makeMockFetch,
  type CapturedRequest,
  viaGlobalFetch,
} from "./push-from-directory-fixtures";
import { isWrite } from "./push-from-directory-validate-mock";

describe("pushFromDirectory concurrency groups", () => {
  const withDirectory = async <T>(
    files: Record<string, string>,
    body: (push: () => ReturnType<typeof pushFromDirectory>) => Promise<T>,
    requests: CapturedRequest[],
    messages: string[],
  ): Promise<T> => {
    const root = mkdtempSync(join(tmpdir(), "scarn-pfd-groups-"));
    const dir = join(root, ".scarn/pipeline-builder");
    mkdirSync(dir, { recursive: true });
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(dir, name), content);
    }
    const previousFetch = globalThis.fetch;
    globalThis.fetch = makeMockFetch(requests);
    try {
      return await body(() =>
        pushFromDirectory(relative(process.cwd(), dir), {
          baseUrl: BASE_URL,
          projectId: "proj-cg",
          fetch: viaGlobalFetch,
          log: (message) => {
            messages.push(message);
          },
        }),
      );
    } finally {
      globalThis.fetch = previousFetch;
      rmSync(root, { recursive: true, force: true });
    }
  };

  const writes = (requests: readonly CapturedRequest[]) =>
    requests
      .filter(isWrite)
      .map((r) => `${r.method} ${new URL(r.url).pathname}`);

  test("publishes exported and step-only groups after environments, before steps", async () => {
    const requests: CapturedRequest[] = [];
    const messages: string[] = [];
    const result = await withDirectory(
      {
        "environments.js": FRONTEND_ENVIRONMENT_JS,
        "concurrency.js": BRANCH_GROUP_JS,
        "steps.js": GROUP_STEPS_JS,
      },
      (push) => push(),
      requests,
      messages,
    );
    expect(result.publishedConcurrencyGroups).toEqual(["branch", "jira"]);
    expect(result.unchangedConcurrencyGroups).toEqual([]);
    expect(writes(requests)).toEqual([
      "PUT /api/projects/proj-cg/environments/frontend",
      "PUT /api/projects/proj-cg/concurrency-groups/branch",
      "PUT /api/projects/proj-cg/concurrency-groups/jira",
      "PUT /api/projects/proj-cg/connectors",
      "PUT /api/step-definitions",
      "PUT /api/step-definitions",
    ]);
    expect(
      requests.find((r) => r.url.endsWith("/concurrency-groups/jira"))?.body,
    ).toEqual({ per: "project", max: 1, waiting: 0 });
    const stepBodies = requests
      .filter((r) => r.url.endsWith("/api/step-definitions"))
      .map((r) => r.body as Record<string, unknown>);
    expect(
      stepBodies.map(({ key, concurrency, concurrencyGroups }) => ({
        key,
        concurrency,
        concurrencyGroups,
      })),
    ).toEqual([
      { key: "jira-sync", concurrency: null, concurrencyGroups: ["jira"] },
      {
        key: "propose-fix",
        concurrency: { max: 1, waiting: 0 },
        concurrencyGroups: ["branch"],
      },
    ]);
    expect(messages).toContain(
      "Found 1 environment(s), 2 concurrency group(s), 0 connector(s), 2 step(s), 0 pipeline document(s) and 0 automation document(s).",
    );
    expect(messages).toContain(
      "✓ concurrency group branch → published (concurrency.js)",
    );
    expect(messages).toContain(
      "✓ concurrency group jira → published (steps.js)",
    );
  });

  test("skips groups whose settings match the server's", async () => {
    const requests: CapturedRequest[] = [];
    const messages: string[] = [];
    const result = await withDirectory(
      { "concurrency.js": BRANCH_GROUP_JS, "steps.js": GROUP_STEPS_JS },
      async (push) => {
        await push();
        requests.length = 0;
        messages.length = 0;
        return push();
      },
      requests,
      messages,
    );
    expect(result.publishedConcurrencyGroups).toEqual([]);
    expect(result.unchangedConcurrencyGroups).toEqual(["branch", "jira"]);
    expect(requests.some((r) => r.url.includes("/concurrency-groups/"))).toBe(
      false,
    );
    expect(messages).toContain(
      "✓ concurrency group branch → unchanged (concurrency.js)",
    );
  });

  test("rejects two groups with one key and different settings before any request", async () => {
    const requests: CapturedRequest[] = [];
    const error = await withDirectory(
      { "concurrency.js": BRANCH_GROUP_JS, "other.js": CONFLICTING_BRANCH_JS },
      async (push) => {
        try {
          await push();
        } catch (caught) {
          return caught;
        }
        return undefined;
      },
      requests,
      [],
    );
    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).toContain('Concurrency group "branch" is defined twice');
    expect(message).toContain("concurrency.js");
    expect(message).toContain("other.js");
    expect(requests).toEqual([]);
  });

  test("lists no groups when there are none to push", async () => {
    const requests: CapturedRequest[] = [];
    const result = await withDirectory(
      { "environments.js": FRONTEND_ENVIRONMENT_JS },
      (push) => push(),
      requests,
      [],
    );
    expect(result.publishedConcurrencyGroups).toEqual([]);
    expect(requests.some((r) => r.url.includes("/concurrency-groups"))).toBe(
      false,
    );
  });
});

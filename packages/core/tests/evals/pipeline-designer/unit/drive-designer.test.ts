import { describe, expect } from "bun:test";
import { concurrentTest } from "tests/utils";
import { starterToContract } from "@/pipeline-definitions/starters/application/list-starters";
import { bugReproStarter } from "@/pipeline-definitions/starters/domain/bug-repro-starter";
import type { DesignerEvalCase } from "../../../../evals/pipeline-designer/cases";
import {
  NUDGE,
  formatRun,
  runCase,
  seedCatalog,
  type DesignerDriver,
} from "../../../../evals/pipeline-designer/drive-designer";

const projectId = "0196917c-532c-75aa-b7d5-0a84b71a1f10";
const sessionId = "0196917c-532c-75aa-b7d5-0a84b71a1f11";

type Call = { method: string; path: string; body: unknown };

const contract = starterToContract(bugReproStarter);
const bugReproBundle = {
  steps: contract.steps.map((step) => ({ ...step, base: null })),
  pipeline: { base: null, document: contract.pipeline },
  automation: { base: null, document: contract.automation },
};

const reuseCase: DesignerEvalCase = {
  id: "reuse",
  prompt: "Reproduce bugs",
  catalog: "starters",
  expect: { mustGateSideEffects: true, reusesPipeline: "bug-repro" },
};

/**
 * A fake API: answers each route from `routes` and records every call.
 * `statuses` are the chat's `latestTaskStatus` on successive polls.
 */
const fakeDriver = (options: {
  statuses: (string | null)[];
  drafts: unknown[];
}) => {
  const calls: Call[] = [];
  const statuses = [...options.statuses];
  const drafts = [...options.drafts];
  const json = (value: object) =>
    new Response(JSON.stringify(value), {
      headers: { "content-type": "application/json" },
    });
  const respond = (url: string, init?: RequestInit): Response => {
    const path = url.replace("http://api.test/api", "");
    const method = init?.method ?? "GET";
    calls.push({
      method,
      path,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
    });
    if (method === "POST" && path.endsWith("/builder/conversations")) {
      return json({ id: sessionId, latestTaskStatus: "queued" });
    }
    if (method === "GET" && path === `/conversations/${sessionId}`) {
      return json({
        id: sessionId,
        latestTaskStatus: statuses.length > 1 ? statuses.shift() : statuses[0],
      });
    }
    if (path.endsWith("/drafts/latest")) {
      const bundle = drafts.length > 1 ? drafts.shift() : drafts[0];
      return json({ draft: bundle ? { bundle } : null });
    }
    if (method === "POST") return json({});
    return new Response("not found", { status: 404 });
  };
  const driver: DesignerDriver = {
    baseUrl: "http://api.test",
    projectId,
    sleep: () => Promise.resolve(),
    turnTimeoutMs: 60_000,
    fetch: (url, init) => Promise.resolve(respond(url, init)),
  };
  return { driver, calls };
};

describe("drive-designer", () => {
  concurrentTest(
    "seeds the catalog by saving each starter's session",
    async () => {
      const { driver, calls } = fakeDriver({ statuses: [], drafts: [] });
      await seedCatalog(driver, "starters");
      expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual(
        ["bug-repro", "error-root-cause", "ci-triage"].flatMap(() => [
          `POST /projects/${projectId}/builder/conversations`,
          `POST /projects/${projectId}/builder/sessions/${sessionId}/save`,
        ]),
      );
      expect(calls[0]?.body).toEqual({ starterKey: "bug-repro" });
    },
  );

  concurrentTest(
    "opens a chat with the prompt, waits, and grades the draft",
    async () => {
      const { driver, calls } = fakeDriver({
        statuses: ["queued", "running", "waiting_for_person"],
        drafts: [bugReproBundle],
      });
      const run = await runCase(driver, reuseCase);
      expect(calls[0]).toEqual({
        method: "POST",
        path: `/projects/${projectId}/builder/conversations`,
        body: { body: "Reproduce bugs" },
      });
      expect(
        calls.filter((call) => call.path === `/conversations/${sessionId}`),
      ).toHaveLength(3);
      expect(run.passed).toBe(true);
      expect(run.sessionId).toBe(sessionId);
      expect(formatRun(run)).toStartWith(`PASS reuse (session ${sessionId})`);
    },
  );

  concurrentTest("nudges once when the first turn saved no draft", async () => {
    const { driver, calls } = fakeDriver({
      statuses: ["waiting_for_person"],
      drafts: [null, bugReproBundle],
    });
    const run = await runCase(driver, reuseCase);
    expect(
      calls
        .filter((call) => call.path.endsWith("/messages"))
        .map((call) => call.body),
    ).toEqual([{ body: NUDGE }]);
    expect(run.passed).toBe(true);
  });

  concurrentTest("fails a case whose designer saved no draft", async () => {
    const { driver } = fakeDriver({ statuses: ["failed"], drafts: [null] });
    const run = await runCase(driver, reuseCase);
    expect(run.passed).toBe(false);
    expect(run.checks.map((check) => check.name)).toEqual(["bundle shape"]);
  });

  concurrentTest("gives up on a turn no machine picks up", async () => {
    let clock = 0;
    const { driver } = fakeDriver({ statuses: ["queued"], drafts: [null] });
    const stuck: DesignerDriver = {
      ...driver,
      now: () => clock,
      sleep: (ms) => {
        clock += ms;
        return Promise.resolve();
      },
    };
    let caught: unknown;
    try {
      await runCase(stuck, reuseCase);
    } catch (error) {
      caught = error;
    }
    expect(String(caught)).toContain("is a machine connected?");
  });
});

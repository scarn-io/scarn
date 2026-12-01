import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import pg from "pg";
import { createApp } from "@scarn/api/app";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { createScarnTreaty } from "tests/treaty";
import { createAppContext } from "@/lib/di";
import { runWithSqlClient } from "@/lib/db";
import { InMemoryObjectStore } from "@/artifacts/infra/in-memory-object-store";
import type { ObjectStore } from "@/artifacts/object-store";
import { fixedTimeProvider, unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import {
  buildStepDefinitionPayload,
  createPipelineLinkedTask,
} from "./task-run-test-support";

const NOW = new Date("2026-06-01T09:00:00.000Z");
const TRANSACTION_CONTROL = /^\s*(begin|commit|rollback|savepoint|release)\b/i;
const ORG_OR_MEMBER_READ = /\bfrom "identity"\."(organization|member)"/i;

const countingPool = () => {
  const statements: string[] = [];
  const pool = new pg.Pool({
    connectionString: process.env["DATABASE_URL"] ?? "",
    max: 2,
  });
  pool.on("connect", (client) => {
    const query = client.query.bind(client) as (...args: unknown[]) => unknown;
    (client as { query: unknown }).query = (...args: unknown[]) => {
      const [first] = args;
      const text =
        typeof first === "string"
          ? first
          : ((first as { text?: string } | undefined)?.text ?? "");
      statements.push(text);
      return query(...args);
    };
  });
  return { pool, statements };
};

/** An in-memory store that also mints presigned PUT URLs. */
const presigningObjectStore = (): ObjectStore => {
  const store: ObjectStore = new InMemoryObjectStore();
  store.getPresignedPutUrl = (key: string) =>
    Promise.resolve(`https://store.test/put/${key}`);
  return store;
};

/**
 * The org id these routes meter and sign with comes from the permission
 * grant, so none of them reads `identity.organization` or `identity.member`.
 */
describe("org id from the permission grant: query counts", () => {
  const appContext = createAppContext({
    timeProvider: fixedTimeProvider(NOW),
    objectStore: presigningObjectStore(),
    objectStorageBucket: "artifacts-bucket",
    logFeedConnection: {
      url: "https://feed.example.com",
      tokenSecret: "log-feed-secret",
    },
  });
  const apiClient = createScarnTreaty(createApp(appContext));
  const { pool, statements } = countingPool();
  let setup:
    | {
        taskRunId: UuidV7;
        claimToken: string;
        headers: { authorization: string };
      }
    | undefined;

  const measure = async <T>(request: () => Promise<T>) => {
    statements.length = 0;
    const result = await runWithSqlClient(pool, request);
    const queries = statements.filter(
      (text) => !TRANSACTION_CONTROL.test(text),
    );
    return { result, queries };
  };

  const requireSetup = () => {
    if (!setup) {
      throw new Error("Expected setup to complete");
    }
    return setup;
  };

  beforeAll(async () => {
    const owner = await createTestUserAndSession({
      email: `org-from-grant-query-count-${crypto.randomUUID()}@example.com`,
    });
    const headers = owner.authHeaders;
    const project = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: "Org From Grant Query Count Project",
          description: "Project for counting org reads",
          gitUrl: "https://github.com/example/test-project.git",
        },
        { headers: { ...headers } },
      ),
    );
    const projectId = parseUuidV7(project.id);
    const stepKey = `org-from-grant-${crypto.randomUUID()}`;
    await unwrapAsync(
      apiClient.api["step-definitions"].post(
        buildStepDefinitionPayload(projectId, stepKey),
        { headers: { ...headers } },
      ),
    );
    const queued = await createPipelineLinkedTask(
      apiClient,
      headers,
      projectId,
      stepKey,
    );
    const [claim] = await unwrapAsync(
      apiClient.api["task-runs"].claims.post(
        {
          projectId,
          workerId: "org-from-grant-worker",
          batchSize: 1,
          leaseDurationSeconds: 30,
          workItemId: queued.workItemId,
        },
        { headers: { ...headers } },
      ),
    );
    if (!claim) {
      throw new Error("Expected a claim");
    }
    setup = {
      taskRunId: parseUuidV7(claim.task.id),
      claimToken: claim.claimToken,
      headers,
    };
  });

  afterAll(async () => {
    await pool.end();
  });

  test("issuing a log feed write token reads no org", async () => {
    const { taskRunId, claimToken, headers } = requireSetup();

    const { result, queries } = await measure(() =>
      unwrapAsync(
        apiClient.api["task-runs"]({ taskRunId })["log-feed-token"].post(
          { claimToken },
          { headers: { ...headers } },
        ),
      ),
    );

    expect(result.token).toBeString();
    expect(queries.filter((text) => ORG_OR_MEMBER_READ.test(text))).toEqual([]);
    expect(queries).toHaveLength(2);
  });

  test("minting an artifact upload URL reads no org", async () => {
    const { taskRunId, claimToken, headers } = requireSetup();

    const { result, queries } = await measure(() =>
      unwrapAsync(
        apiClient.api["task-runs"]({ taskRunId })["artifact-upload-url"].post(
          {
            claimToken,
            relativeStorePath: "reports/summary.json",
            contentType: "application/json",
            sizeBytes: 128,
          },
          { headers: { ...headers } },
        ),
      ),
    );

    expect(result.uploadUrl).toStartWith("https://store.test/put/");
    expect(queries.filter((text) => ORG_OR_MEMBER_READ.test(text))).toEqual([]);
    expect(queries).toHaveLength(3);
  });

  test("reading the log archive reads no org", async () => {
    const { taskRunId, claimToken, headers } = requireSetup();
    await unwrapAsync(
      apiClient.api["task-runs"]({ taskRunId }).logs.post(
        {
          claimToken,
          lines: [
            {
              seq: 1,
              stream: "worker",
              ts: NOW.toISOString(),
              content: "starting step",
              level: "info",
            },
          ],
        },
        { headers: { ...headers } },
      ),
    );
    await unwrapAsync(
      apiClient.api["task-runs"]({ taskRunId }).completions.post(
        {
          claimToken,
          status: "succeeded",
          resultJson: { status: "completed" },
          errorJson: null,
        },
        { headers: { ...headers } },
      ),
    );

    const { result, queries } = await measure(() =>
      unwrapAsync(
        apiClient.api["task-runs"]({ taskRunId }).logs.archive.get({
          headers: { ...headers },
        }),
      ),
    );

    expect(result.sizeBytes).toBeGreaterThan(0);
    expect(queries.filter((text) => ORG_OR_MEMBER_READ.test(text))).toEqual([]);
    expect(queries).toHaveLength(5);
  });
});

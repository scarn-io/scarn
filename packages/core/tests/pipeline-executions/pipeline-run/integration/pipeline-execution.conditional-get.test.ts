/**
 * `GET /pipeline-executions/:id` tags each read with an `ETag` that changes
 * whenever anything the detail shows can, and answers a poller holding the
 * current tag with an empty 304, after the same authorization as a full read.
 */
import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { createApp } from "@scarn/api/app";
import {
  createUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import { pipelineRuns, taskRuns } from "@/lib/db/schema";
import type { TimeProvider } from "@/lib/time-provider";
import { serialTest } from "tests/utils";
import {
  at,
  createOutsider,
  createRunsProject,
  seedOpenQuestion,
  seedPipeline,
  seedRun,
  seedTask,
  seedTaskRun,
  seedVisit,
  seedWorkItem,
  type RunsProject,
} from "../../project-runs/integration/project-runs-test-support";

let now = at(30);
const clock: TimeProvider = {
  now: () => now,
  nowIso: () => now.toISOString(),
};
const app = createApp(createAppContext({ timeProvider: clock }));

const getExecution = (runId: UuidV7, headers: Record<string, string> = {}) =>
  app.handle(
    new Request(`http://localhost/api/pipeline-executions/${runId}`, {
      headers,
    }),
  );

describe("pipeline execution detail: conditional GET", () => {
  let project: RunsProject;
  let runId: UuidV7;
  let workItemId: UuidV7;
  let visitId: UuidV7;
  let taskRunId: UuidV7;

  const read = async (etag?: string) => {
    const response = await getExecution(runId, {
      ...project.member.authHeaders,
      ...(etag === undefined ? {} : { "if-none-match": etag }),
    });
    return {
      status: response.status,
      etag: response.headers.get("etag") ?? "",
      cacheControl: response.headers.get("cache-control"),
      text: await response.text(),
    };
  };

  /** The tag after `change`, asserting the old one no longer revalidates. */
  const expectChangedBy = async (change: () => Promise<void>) => {
    const before = (await read()).etag;
    await change();
    const after = await read(before);
    expect(after.status).toBe(200);
    expect(after.etag).not.toBe(before);
    expect((await read(after.etag)).status).toBe(304);
  };

  beforeAll(async () => {
    project = await createRunsProject();
    const { projectId } = project;
    const pipeline = await seedPipeline(projectId);
    workItemId = (await seedWorkItem({ projectId })).id;
    runId = await seedRun({
      projectId,
      pipeline,
      workItemId,
      status: "active",
      minute: 1,
      triggeredByUserId: project.owner.userId,
    });
    const taskId = await seedTask({
      projectId,
      workItemId,
      status: "running",
      minute: 1,
    });
    taskRunId = await seedTaskRun({
      taskId,
      projectId,
      workItemId,
      status: "running",
      leaseExpiresAt: at(60),
    });
    visitId = await seedVisit({
      runId,
      nodeId: "build",
      nodeKind: "step",
      status: "active",
      taskId,
      minute: 1,
    });
  });

  serialTest(
    "tags a read and answers 304 with no body while nothing changes",
    async () => {
      const first = await read();
      expect(first.status).toBe(200);
      expect(first.etag).toMatch(/^"v1-[0-9a-f]{32}"$/);
      expect(first.cacheControl).toBe("private, no-cache");
      expect(JSON.parse(first.text)).toMatchObject({
        id: runId,
        visits: [{ id: visitId, tasks: [{ status: "running" }] }],
      });

      const second = await read(first.etag);
      expect(second).toEqual({
        status: 304,
        etag: first.etag,
        cacheControl: "private, no-cache",
        text: "",
      });
      expect((await read('"something-else"')).status).toBe(200);
    },
  );

  serialTest("changes when the run row changes", async () => {
    await expectChangedBy(async () => {
      await getDb()
        .update(pipelineRuns)
        .set({ status: "waiting", updatedAt: at(5) })
        .where(eq(pipelineRuns.id, runId));
    });
  });

  serialTest(
    "changes when a visit is inserted, even with an older timestamp",
    async () => {
      await expectChangedBy(async () => {
        await seedVisit({
          runId,
          nodeId: "ask",
          nodeKind: "wait",
          status: "waiting",
          minute: 0,
        });
      });
    },
  );

  serialTest("changes when a question is inserted", async () => {
    await expectChangedBy(async () => {
      await seedOpenQuestion({
        projectId: project.projectId,
        workItemId,
        runId,
        visitId,
        body: "Which branch?",
      });
    });
  });

  serialTest(
    "changes when a Task run's lease lapses with no write",
    async () => {
      await expectChangedBy(() => {
        now = at(61);
        return Promise.resolve();
      });
      const detail = JSON.parse((await read()).text) as {
        visits: { id: string; tasks: { status: string }[] }[];
      };
      expect(
        detail.visits.find((visit) => visit.id === visitId)?.tasks,
      ).toMatchObject([{ status: "abandoned" }]);
    },
  );

  serialTest("changes when a Task run's status changes", async () => {
    await expectChangedBy(async () => {
      await getDb()
        .update(taskRuns)
        .set({ status: "succeeded", completedAt: at(62) })
        .where(eq(taskRuns.id, taskRunId));
    });
  });

  serialTest("stays the same when a Task run only heartbeats", async () => {
    const taskId = await seedTask({
      projectId: project.projectId,
      workItemId,
      status: "running",
      minute: 2,
    });
    const liveRunId = await seedTaskRun({
      taskId,
      projectId: project.projectId,
      workItemId,
      status: "running",
      leaseExpiresAt: at(120),
    });
    await seedVisit({
      runId,
      nodeId: "lint",
      nodeKind: "step",
      status: "active",
      taskId,
      minute: 2,
    });
    const before = (await read()).etag;
    await getDb()
      .update(taskRuns)
      .set({ lastHeartbeatAt: now, leaseExpiresAt: at(180) })
      .where(eq(taskRuns.id, liveRunId));
    expect((await read(before)).status).toBe(304);
  });

  serialTest(
    "refuses a caller who can't read the run before any 304",
    async () => {
      const { etag } = await read();
      const outsider = await createOutsider();
      const refused = await getExecution(runId, {
        ...outsider.authHeaders,
        "if-none-match": etag,
      });
      const refusedWithoutTag = await getExecution(runId, {
        ...outsider.authHeaders,
      });
      expect(refused.status).toBe(refusedWithoutTag.status);
      expect([403, 404]).toContain(refused.status);
      expect(refused.headers.get("etag")).toBeNull();

      const anonymous = await getExecution(runId, { "if-none-match": etag });
      expect([401, 403, 404]).toContain(anonymous.status);
    },
  );

  serialTest("is 404 for an unknown run, whatever the tag", async () => {
    const unknown = await getExecution(createUuidV7(), {
      ...project.member.authHeaders,
      "if-none-match": "*",
    });
    expect(unknown.status).toBe(404);
  });
});

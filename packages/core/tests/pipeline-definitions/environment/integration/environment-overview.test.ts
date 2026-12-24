import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { concurrentTest } from "tests/utils";
import { getDb } from "@/lib/db";
import { projects } from "@/lib/db/schema";
import {
  createPipeline,
  createStep,
  daysAgo,
  entryNamed,
  environmentRepo,
  fakeAuthz,
  insertRun,
  overview,
  publish,
  withProject,
} from "./environment-overview-test-support";

describe("environment overview", () => {
  concurrentTest(
    "lists each live environment with its latest content and checks executions:read",
    async () => {
      await withProject(async ({ projectId }) => {
        await publish(projectId, "web", { description: "one" });
        await publish(projectId, "web", {
          description: "two",
          runtime: { kind: "image", ref: "node:22" },
        });
        const deleted = await publish(projectId, "gone");
        await environmentRepo.save(deleted.environment.delete(new Date()));
        const authz = fakeAuthz();

        const entries = await overview(projectId, authz);

        expect(authz.requireProjectPermission).toHaveBeenCalledWith({
          projectId,
          permission: "executions:read",
        });
        expect(entries.map((entry) => entry.name)).toEqual(["web"]);
        expect(entries[0]).toMatchObject({
          description: "two",
          latestVersion: 2,
          content: {
            description: "two",
            runtime: { kind: "image", ref: "node:22" },
          },
          assignedTo: [],
          chatDefaults: false,
          stats: {
            runningNow: 0,
            runs7d: 0,
            p50StartMs: null,
            startSamples: 0,
          },
        });
      });
    },
  );

  concurrentTest(
    "attributes runs on every version to the same environment",
    async () => {
      await withProject(async (owners) => {
        const v1 = await publish(owners.projectId, "web", {
          description: "one",
        });
        const v2 = await publish(owners.projectId, "web", {
          description: "two",
        });
        for (const [index, startMs] of [100, 200, 300].entries()) {
          await insertRun(owners, {
            environmentVersionId: index === 0 ? v1.versionId : v2.versionId,
            startMs,
          });
        }
        await insertRun(owners, {
          environmentVersionId: v1.versionId,
          startMs: 400,
        });
        await insertRun(owners, {
          environmentVersionId: v2.versionId,
          startMs: 500,
        });
        await insertRun(owners, {
          environmentVersionId: v1.versionId,
          status: "running",
        });

        const entry = entryNamed(await overview(owners.projectId), "web");

        expect(entry.stats).toEqual({
          runningNow: 1,
          runs7d: 6,
          p50StartMs: 300,
          startSamples: 5,
        });
      });
    },
  );

  concurrentTest(
    "counts runs in the last 7 days, and running ones however old",
    async () => {
      await withProject(async (owners) => {
        const { versionId } = await publish(owners.projectId, "web");
        await insertRun(owners, {
          environmentVersionId: versionId,
          createdAt: daysAgo(6.9),
          startMs: 1_000,
        });
        await insertRun(owners, {
          environmentVersionId: versionId,
          createdAt: daysAgo(7.1),
          startMs: 9_000,
        });
        await insertRun(owners, {
          environmentVersionId: versionId,
          createdAt: daysAgo(30),
          status: "running",
        });
        await insertRun(owners, {
          environmentVersionId: versionId,
          createdAt: daysAgo(1),
          status: "running",
          leaseExpiresAt: daysAgo(0.5),
        });

        const entry = entryNamed(await overview(owners.projectId), "web");

        expect(entry.stats).toEqual({
          runningNow: 1,
          runs7d: 2,
          p50StartMs: null,
          startSamples: 1,
        });
      });
    },
  );

  concurrentTest(
    "shows no p50 under 5 samples and the median from 5",
    async () => {
      await withProject(async (owners) => {
        const few = await publish(owners.projectId, "few");
        const enough = await publish(owners.projectId, "enough");
        for (const startMs of [1_000, 2_000, 3_000, 4_000]) {
          await insertRun(owners, {
            environmentVersionId: few.versionId,
            startMs,
          });
          await insertRun(owners, {
            environmentVersionId: enough.versionId,
            startMs,
          });
        }
        await insertRun(owners, { environmentVersionId: few.versionId });
        await insertRun(owners, {
          environmentVersionId: enough.versionId,
          startMs: 10_000,
        });

        const entries = await overview(owners.projectId);

        expect(entryNamed(entries, "few").stats).toEqual({
          runningNow: 0,
          runs7d: 5,
          p50StartMs: null,
          startSamples: 4,
        });
        expect(entryNamed(entries, "enough").stats).toEqual({
          runningNow: 0,
          runs7d: 5,
          p50StartMs: 3_000,
          startSamples: 5,
        });
      });
    },
  );

  concurrentTest(
    "leaves out deleted environments and inline-environment runs",
    async () => {
      await withProject(async (owners) => {
        const live = await publish(owners.projectId, "web");
        const deleted = await publish(owners.projectId, "gone");
        await environmentRepo.save(deleted.environment.delete(new Date()));
        await insertRun(owners, { environmentVersionId: live.versionId });
        await insertRun(owners, { environmentVersionId: deleted.versionId });
        await insertRun(owners, { environmentVersionId: null });
        await insertRun(owners, {
          environmentVersionId: null,
          status: "running",
        });

        const entries = await overview(owners.projectId);

        expect(entries.map((entry) => entry.name)).toEqual(["web"]);
        expect(entryNamed(entries, "web").stats).toMatchObject({
          runningNow: 0,
          runs7d: 1,
        });
      });
    },
  );

  concurrentTest(
    "assigns active steps with their active pipelines, and chat defaults",
    async () => {
      await withProject(async ({ projectId }) => {
        await publish(projectId, "web");
        await publish(projectId, "other");
        const named = { kind: "named" as const, name: "web" };
        const active = await createStep(projectId, "b_active", named);
        const lonely = await createStep(projectId, "a_lonely", named);
        const archived = await createStep(
          projectId,
          "archived",
          named,
          "archived",
        );
        await createStep(projectId, "draft", named, "draft");
        await createStep(projectId, "elsewhere", {
          kind: "named",
          name: "other",
        });
        await createStep(projectId, "inline", null);
        const pipelineId = await createPipeline(projectId, "Ship it", [
          active,
          lonely,
        ]);
        await createPipeline(projectId, "Archived pipeline", [active], {
          archived: true,
        });
        await createPipeline(projectId, "Moved on", [], {
          historicalPins: [lonely],
        });
        await createPipeline(projectId, "Archived step", [archived]);
        const alsoId = await createPipeline(projectId, "Also", [active]);
        await getDb()
          .update(projects)
          .set({ chatDefaultsJson: { environment: named } })
          .where(eq(projects.id, projectId));

        const entries = await overview(projectId);

        expect(entryNamed(entries, "web").assignedTo).toEqual([
          {
            stepKey: "a_lonely",
            stepKind: "user_defined",
            pipelines: [{ id: pipelineId, name: "Ship it" }],
          },
          {
            stepKey: "b_active",
            stepKind: "user_defined",
            pipelines: [
              { id: alsoId, name: "Also" },
              { id: pipelineId, name: "Ship it" },
            ],
          },
        ]);
        expect(entryNamed(entries, "web").chatDefaults).toBe(true);
        expect(entryNamed(entries, "other")).toMatchObject({
          assignedTo: [
            { stepKey: "elsewhere", stepKind: "user_defined", pipelines: [] },
          ],
          chatDefaults: false,
        });
      });
    },
  );
});

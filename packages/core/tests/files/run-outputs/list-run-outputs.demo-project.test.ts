/**
 * `/runs` over the demo seed's coupon-double-apply flagship, which records
 * real captured artifacts for its `reproduce-in-browser` step. Seeded into a
 * throwaway project, as `seed-demo-coupon-double-apply-flagship.test.ts`
 * does, so the seed's natural keys are unclaimed.
 */
import { beforeAll, describe, expect } from "bun:test";
import type { UserAuthorizationService } from "@/access/authorization/application/user-authorization-service";
import { InMemoryObjectStore } from "@/artifacts/infra/in-memory-object-store";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { ensureDemoCouponDoubleApplyFlagship } from "@/demo-project/application/seed-demo-coupon-double-apply-flagship";
import { TRIAGE_AND_INVESTIGATE_PIPELINE_KEY } from "@/demo-project/application/triage-and-investigate-pipeline-fixture";
import { listRunOutputs } from "@/files/run-outputs/application/list-run-outputs";
import type { ListRunOutputsInput } from "@/files/run-outputs/contracts/run-outputs-contracts";
import { createAppContext, type AppContext } from "@/lib/di";
import { createProject } from "@/projects/project/application/create-project";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import { fixedTimeProvider, serialTest } from "tests/utils";

const NOW = new Date("2026-08-16T12:00:00.000Z");

let appContext: AppContext;
let projectId: UuidV7;
let userAuthz: UserAuthorizationService;

const list = (input: Omit<ListRunOutputsInput, "projectId"> = {}) =>
  listRunOutputs(
    { kind: "user", userAuthz },
    { ...input, projectId },
    {
      runOutputsRepo: appContext.runOutputsRepo,
      createUserAuthorizationService: appContext.createUserAuthorizationService,
      timeProvider: appContext.timeProvider,
    },
  );

beforeAll(
  async () => {
    appContext = createAppContext({
      timeProvider: fixedTimeProvider(NOW),
      objectStore: new InMemoryObjectStore(),
    });
    const owner = await createTestUserAndSession({
      email: `runs-demo-${crypto.randomUUID()}@example.com`,
    });
    userAuthz = appContext.createUserAuthorizationService(
      parseUuidV7(owner.userId),
    );
    const project = await createProject(
      {
        name: `Runs Demo ${crypto.randomUUID()}`,
        description: "Throwaway project for /runs over the demo seed",
        gitUrl: "https://github.com/example/test-project.git",
        source: "manual",
      },
      {
        userAuthz,
        projectRepo: appContext.projectRepo,
        orgRepo: appContext.orgRepo,
        timeProvider: appContext.timeProvider,
        domainEventDispatcher: appContext.domainEventDispatcher,
        analytics: appContext.analytics,
      },
    );
    projectId = parseUuidV7(project.id);
    await ensureDemoCouponDoubleApplyFlagship(appContext, projectId, userAuthz);
  },
  { timeout: 20_000 },
);

describe("/runs over the demo project", () => {
  serialTest(
    "lists the flagship's pipeline, run, step and outputs",
    async () => {
      const pipelines = await list();
      expect(pipelines.items).toMatchObject([
        {
          type: "pipeline",
          key: TRIAGE_AND_INVESTIGATE_PIPELINE_KEY,
          outputCount: 2,
        },
      ]);
      const pipeline = pipelines.items[0];
      if (pipeline?.type !== "pipeline") {
        throw new Error("Expected a pipeline folder");
      }

      const runs = await list({ pipelineGraphId: pipeline.pipelineGraphId });
      expect(runs.items).toHaveLength(1);
      const run = runs.items[0];
      if (run?.type !== "pipelineRun") {
        throw new Error("Expected a pipeline run folder");
      }
      expect(run.name).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} · [0-9a-f]{4}$/);
      expect(run.updatedAt).toBe(pipeline.updatedAt);

      const steps = await list({
        pipelineGraphId: pipeline.pipelineGraphId,
        pipelineRunId: run.pipelineRunId,
      });
      expect(steps.items).toMatchObject([
        {
          type: "step",
          nodeKey: "reproduce-in-browser",
          outputCount: 2,
          updatedAt: run.updatedAt,
        },
      ]);

      const outputs = await list({
        pipelineGraphId: pipeline.pipelineGraphId,
        pipelineRunId: run.pipelineRunId,
        nodeKey: "reproduce-in-browser",
        sort: "modified",
      });
      const files = outputs.items.flatMap((item) =>
        item.type === "output" ? [item] : [],
      );
      const folders = outputs.items.filter((item) => item.type === "folder");
      expect(files.length + folders.length).toBeGreaterThan(0);
      expect(files.every((file) => !file.expired)).toBe(true);
    },
  );
});

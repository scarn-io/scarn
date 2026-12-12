/**
 * `setups` and `setup_keys` storage (plan `setups-and-library` decision 15):
 * the live-key unique index, the live-owner lookup, and `setup_id` on the
 * step, pipeline and automation rows.
 */
import { beforeAll, describe, expect } from "bun:test";
import { getDb } from "@/lib/db";
import { projects } from "@/lib/db/schema";
import { isUniqueViolation } from "@/lib/db/unique-violation";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { AutomationEntity } from "@/pipeline-definitions/automation/domain/automation-entity";
import { DrizzleAutomationRepo } from "@/pipeline-definitions/automation/infra/drizzle-automation-repo";
import { PipelineGraphEntity } from "@/pipeline-definitions/pipeline-graph/domain/pipeline-graph-entity";
import { DrizzlePipelineGraphRepo } from "@/pipeline-definitions/pipeline-graph/infra/drizzle-pipeline-graph-repo";
import {
  CustomSetupEntity,
  LibrarySetupEntity,
} from "@/pipeline-definitions/setup/domain/setup-entity";
import { DrizzleSetupRepo } from "@/pipeline-definitions/setup/infra/drizzle-setup-repo";
import { StepDefinitionEntity } from "@/pipeline-definitions/step-definition/domain/step-definition-entity";
import { DrizzleStepDefinitionRepo } from "@/pipeline-definitions/step-definition/infra/drizzle-step-definition-repo";
import { concurrentTest } from "tests/utils";
import v1LibraryFixture from "../fixtures/v1-library.json";

const now = new Date("2026-12-01T00:00:00.000Z");

const thrownBy = async (run: () => Promise<unknown>): Promise<unknown> => {
  try {
    await run();
    return null;
  } catch (error: unknown) {
    return error;
  }
};

describe("drizzle setup repo", () => {
  const setupRepo = new DrizzleSetupRepo();
  let projectId: UuidV7;
  let userId: UuidV7;

  beforeAll(async () => {
    projectId = createUuidV7();
    userId = createUuidV7();
    await getDb()
      .insert(projects)
      .values({
        id: projectId,
        name: "Setup repo project",
        slug: `setup-repo-${crypto.randomUUID()}`,
        gitUrl: "https://github.com/example/test-project.git",
        createdByUserId: userId,
        orgId: createUuidV7(),
      });
  });

  const uniqueKey = (name: string) =>
    `${name}-${crypto.randomUUID().slice(0, 8)}`;

  const librarySetup = (key: string) =>
    LibrarySetupEntity.create({
      projectId,
      key,
      entryRef: "scarn/jira-import",
      versionSpec: "^1.2.0",
      resolvedVersion: "1.2.3",
      options: v1LibraryFixture.optionsJson,
      createdByUserId: userId,
      now,
    });

  concurrentTest("creates a library setup and finds it by key", async () => {
    const key = uniqueKey("jira-import");
    const setup = await setupRepo.insert(librarySetup(key));

    const found = await setupRepo.findLiveByKey(projectId, key);
    if (found?.kind !== "library") throw new Error("expected a library setup");
    expect(found.id).toBe(setup.id);
    expect(found.options).toEqual(v1LibraryFixture.optionsJson);
    expect(found.state).toBe("active");
    expect(found.createdByUserId).toBe(userId);
    expect((await setupRepo.findById(projectId, setup.id))?.key).toBe(key);
    expect(
      (await setupRepo.listLive(projectId)).map((live) => live.id),
    ).toContain(setup.id);
  });

  concurrentTest("two live setups can't share a key", async () => {
    const key = uniqueKey("taken");
    await setupRepo.insert(librarySetup(key));

    const error = await thrownBy(
      async () =>
        await setupRepo.insert(
          CustomSetupEntity.create({
            projectId,
            key,
            conversationId: null,
            createdByUserId: userId,
            now,
          }),
        ),
    );

    expect(error).toBeInstanceOf(Error);
    expect(isUniqueViolation(error as Error)).toBe(true);
  });

  concurrentTest("an archived setup doesn't hold its key", async () => {
    const key = uniqueKey("reinstalled");
    const first = await setupRepo.insert(librarySetup(key));
    await setupRepo.update(first.archive(now));

    const second = await setupRepo.insert(librarySetup(key));

    expect((await setupRepo.findLiveByKey(projectId, key))?.id).toBe(
      second.id,
    );
    expect((await setupRepo.findById(projectId, first.id))?.isLive).toBe(
      false,
    );
    expect(
      (await setupRepo.listLive(projectId)).map((live) => live.id),
    ).not.toContain(first.id);
  });

  concurrentTest(
    "the owner lookup skips keys a push took over",
    async () => {
      const setup = await setupRepo.insert(
        librarySetup(uniqueKey("owner")),
      );
      const stepKey = uniqueKey("triage");
      const pipelineKey = uniqueKey("import");
      await setupRepo.addKeys(
        setup,
        [
          { definitionKind: "step", key: stepKey },
          { definitionKind: "pipeline", key: pipelineKey },
        ],
        now,
      );
      await setupRepo.markKeyTakenOver(
        setup.id,
        { definitionKind: "step", key: stepKey },
        new Date("2026-12-02T00:00:00.000Z"),
      );

      const owners = await setupRepo.findLiveOwnersOfKeys(projectId, [
        { definitionKind: "step", key: stepKey },
        { definitionKind: "pipeline", key: pipelineKey },
        { definitionKind: "automation", key: pipelineKey },
      ]);

      expect(
        owners.map((owner) => [
          owner.definitionKind,
          owner.key,
          owner.setup.id,
        ]),
      ).toEqual([["pipeline", pipelineKey, setup.id]]);
      const keys = await setupRepo.listKeys(setup.id);
      const ownedUntilByKey = new Map(
        keys.map((key) => [key.key, key.ownedUntil?.toISOString() ?? null]),
      );
      expect(ownedUntilByKey.get(stepKey)).toBe("2026-12-02T00:00:00.000Z");
      expect(ownedUntilByKey.get(pipelineKey)).toBeNull();
    },
  );

  concurrentTest(
    "adding a key a setup lost makes it the owner again",
    async () => {
      const setup = await setupRepo.insert(librarySetup(uniqueKey("again")));
      const ref = { definitionKind: "automation" as const, key: uniqueKey("a") };
      await setupRepo.addKeys(setup, [ref], now);
      await setupRepo.markKeyTakenOver(setup.id, ref, now);
      await setupRepo.addKeys(setup, [ref], now);

      const owners = await setupRepo.findLiveOwnersOfKeys(projectId, [ref]);

      expect(owners.map((owner) => owner.setup.id)).toEqual([setup.id]);
    },
  );

  concurrentTest(
    "setup_id round-trips on step, pipeline and automation rows",
    async () => {
      const setup = await setupRepo.insert(librarySetup(uniqueKey("owned")));

      const step = await new DrizzleStepDefinitionRepo().create(
        StepDefinitionEntity.create({
          projectId,
          key: uniqueKey("owned-step"),
          name: "Owned step",
          prompt: "Do the thing",
          version: 1,
          kind: "user_defined",
          inputSchemaJson: { type: "object" },
          resultSchemaJson: { type: "object" },
          taskExecutionConfigId: null,
          status: "active",
          setupId: setup.id,
        }),
      );
      expect(step.setupId).toBe(setup.id);

      const pipelineRepo = new DrizzlePipelineGraphRepo();
      const pipeline = await pipelineRepo.insertHandle(
        PipelineGraphEntity.create({
          projectId,
          key: uniqueKey("owned-pipeline"),
          name: "Owned pipeline",
          setupId: setup.id,
        }),
      );
      expect(pipeline.setupId).toBe(setup.id);
      const released = await pipelineRepo.updateHandle(
        pipeline.withSetupId(null, now),
      );
      expect(released.setupId).toBeNull();

      const automationRepo = new DrizzleAutomationRepo();
      const automation = await automationRepo.insert(
        AutomationEntity.create({
          projectId,
          key: uniqueKey("owned-automation"),
          title: null,
          scope: "project",
          setupId: setup.id,
        }),
      );
      expect(automation?.setupId).toBe(setup.id);
      if (!automation) throw new Error("expected an automation");
      const releasedAutomation = await automationRepo.update(
        automation.withSetupId(null, now),
      );
      expect(releasedAutomation.setupId).toBeNull();
    },
  );
});

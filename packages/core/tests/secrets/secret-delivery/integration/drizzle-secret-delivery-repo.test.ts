import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { noopLogger } from "@scarn/observability/logging";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { projects, secretDeliveries, taskRuns } from "@/lib/db/schema";
import { DrizzleMachineRepo } from "@/machines/machine/infra/drizzle-machine-repo";
import { ProjectSecretEntity } from "@/secrets/secret/domain/secret-entity";
import { projectSecretOwner } from "@/secrets/secret/domain/secret-owner";
import { DrizzleSecretRepo } from "@/secrets/secret/infra/drizzle-secret-repo";
import { createSecretDelivery } from "@/secrets/secret-delivery/domain/secret-delivery";
import { DrizzleSecretDeliveryRepo } from "@/secrets/secret-delivery/infra/drizzle-secret-delivery-repo";
import { concurrentTest } from "tests/utils";
import {
  seedTaskPrerequisites,
  seedTaskRunParent,
} from "tests/lib/db/seed-task-prerequisites";

describe("DrizzleSecretDeliveryRepo", () => {
  const repo = new DrizzleSecretDeliveryRepo();
  const secretRepo = new DrizzleSecretRepo();
  const machineRepo = new DrizzleMachineRepo(noopLogger);

  const withProject = async (
    run: (seeded: {
      projectId: UuidV7;
      taskRunId: UuidV7;
      userId: UuidV7;
      saveSecret: (name: string) => Promise<UuidV7>;
    }) => Promise<void>,
  ) => {
    const db = getDb();
    const projectId = createUuidV7();
    await db.insert(projects).values({
      id: projectId,
      name: "Secret deliveries test project",
      slug: `secret-deliveries-${crypto.randomUUID()}`,
      gitUrl: "https://github.com/example/test-project.git",
      createdByUserId: createUuidV7(),
      orgId: createUuidV7(),
    });
    const { workItemId } = await seedTaskPrerequisites(projectId, db);
    const taskRunId = createUuidV7();
    await db.insert(taskRuns).values({
      id: taskRunId,
      projectId,
      workItemId,
      ...(await seedTaskRunParent({ projectId, workItemId }, db)),
      status: "running",
    });
    const saveSecret = async (name: string) => {
      const saved = await secretRepo.save(
        ProjectSecretEntity.create({
          owner: projectSecretOwner(projectId),
          name,
          encryptedValue: {
            ciphertext: Buffer.from("ciphertext"),
            iv: Buffer.alloc(12),
            authTag: Buffer.alloc(16),
            keyVersion: 1,
          },
          lastFour: "abcd",
          now: new Date("2026-10-20T12:00:00.000Z"),
        }),
      );
      return saved.id;
    };
    try {
      await run({ projectId, taskRunId, userId: createUuidV7(), saveSecret });
    } finally {
      await db.delete(projects).where(eq(projects.id, projectId));
    }
  };

  concurrentTest(
    "lastPerSecret returns each secret's newest delivery with its machine's name",
    () =>
      withProject(async ({ projectId, taskRunId, userId, saveSecret }) => {
        const apiKey = await saveSecret("API_KEY");
        const other = await saveSecret("OTHER");
        await saveSecret("NEVER_SENT");
        await machineRepo.recordReport(
          {
            userId,
            machineId: "m-repo",
            name: "ci-runner",
            cliVersion: null,
            providers: null,
          },
          projectId,
        );
        const delivery = (
          secretId: UuidV7,
          deliveredAt: string,
          machineId: string | null,
        ) =>
          createSecretDelivery({
            projectId,
            secretId,
            secretName: "API_KEY",
            taskRunId,
            userId,
            machineId,
            deliveredAt: new Date(deliveredAt),
          });

        await repo.record([
          delivery(apiKey, "2026-10-21T08:00:00.000Z", null),
          delivery(apiKey, "2026-10-21T09:00:00.000Z", "m-repo"),
          delivery(other, "2026-10-21T07:00:00.000Z", "m-gone"),
        ]);

        const last = await repo.lastPerSecret(projectId);
        expect([...last.keys()].sort()).toEqual([apiKey, other].sort());
        expect(last.get(apiKey)).toEqual({
          secretId: apiKey,
          deliveredAt: new Date("2026-10-21T09:00:00.000Z"),
          userId,
          machineId: "m-repo",
          machineName: "ci-runner",
        });
        expect(last.get(other)).toMatchObject({
          machineId: "m-gone",
          machineName: null,
        });
      }),
  );

  concurrentTest(
    "deleteOlderThan deletes deliveries before the cutoff and keeps the rest",
    () =>
      withProject(async ({ projectId, taskRunId, userId, saveSecret }) => {
        const secretId = await saveSecret("API_KEY");
        const at = (deliveredAt: string) =>
          createSecretDelivery({
            projectId,
            secretId,
            secretName: "API_KEY",
            taskRunId,
            userId,
            machineId: null,
            deliveredAt: new Date(deliveredAt),
          });
        const old = at("1999-03-01T00:00:00.000Z");
        const atCutoff = at("2000-01-01T00:00:00.000Z");
        const recent = at("2026-10-21T00:00:00.000Z");
        await repo.record([old, atCutoff, recent]);

        const deleted = await repo.deleteOlderThan(
          new Date("2000-01-01T00:00:00.000Z"),
        );

        expect(deleted).toBeGreaterThanOrEqual(1);
        const remaining = await getDb()
          .select({ id: secretDeliveries.id })
          .from(secretDeliveries)
          .where(eq(secretDeliveries.secretId, secretId));
        expect(remaining.map((row) => row.id).sort()).toEqual(
          [atCutoff.id, recent.id].sort(),
        );
      }),
  );
});

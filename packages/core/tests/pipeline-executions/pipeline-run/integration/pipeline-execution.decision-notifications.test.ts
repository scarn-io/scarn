import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { automations, pipelineRuns } from "@/lib/db/schema";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import { serialTest, unwrapAsync } from "tests/utils";
import { createPipelineRunHarness } from "./pipeline-run-test-support";

describe("pipeline execution notifications: decision waits", () => {
  const harness = createPipelineRunHarness("pipeline-run-decision-notify");

  beforeAll(async () => {
    await harness.setUp();
  });

  const decisionDocument = (): PipelineDocument => ({
    schemaVersion: 1,
    key: harness.uniqueKey("decision-notify"),
    start: { to: "draft" },
    nodes: {
      draft: {
        kind: "step",
        step: harness.requireSetup().stepKey,
        next: { routes: [{ to: "review" }] },
      },
      review: {
        kind: "wait",
        for: "decision",
        title: "Ship the draft?",
        actions: [{ key: "approve", label: "Approve" }],
        next: { routes: [{ to: "done" }] },
      },
      done: { kind: "succeed" },
    },
  });

  const addMember = async () => {
    const { projectId, headers } = harness.requireSetup();
    const member = await createTestUserAndSession({
      email: `decision-notify-${crypto.randomUUID()}@example.com`,
    });
    await unwrapAsync(
      harness.apiClient.api
        .projects({ projectId })
        .members({ userId: member.userId })
        .role.put({ role: "write" }, { headers }),
    );
    return member;
  };

  const listNotifications = async (
    workItemId: UuidV7,
    headers: { authorization: string },
  ) =>
    await unwrapAsync(
      harness.apiClient.api
        .projects({ projectId: harness.requireSetup().projectId })
        .notifications.get({ query: { workItemId }, headers }),
    );

  /** Hands the run to an automation `enabledByUserId` enabled, as if it had started it. */
  const handToAutomation = async (
    executionId: UuidV7,
    enabledByUserId: string,
  ) => {
    const automationId = createUuidV7();
    await getDb()
      .insert(automations)
      .values({
        id: automationId,
        projectId: harness.requireSetup().projectId,
        key: harness.uniqueKey("decision-notify-auto"),
        scope: "project",
        enabled: true,
        enabledByUserId: parseUuidV7(enabledByUserId),
      });
    await getDb()
      .update(pipelineRuns)
      .set({ startedByAutomationId: automationId, triggeredByUserId: null })
      .where(eq(pipelineRuns.id, executionId));
  };

  serialTest(
    "an automation's decision wait notifies whoever enabled the automation",
    async () => {
      const { headers, userId } = harness.requireSetup();
      const member = await addMember();
      const { executionId, workItemId } =
        await harness.startRun(decisionDocument());
      await handToAutomation(executionId, member.userId);
      const workItem = parseUuidV7(workItemId);

      await harness.complete(await harness.claimOne(workItemId), "succeeded");

      const review = harness.visitOf(
        await harness.getRun(executionId),
        "review",
      );
      const ownerView = await listNotifications(workItem, headers);
      expect(ownerView).toHaveLength(1);
      expect(ownerView[0]).toMatchObject({
        pipelineExecutionId: executionId,
        taskId: null,
        kind: "feedback_request",
        source: "system",
        body: "Decision needed: Ship the draft?",
        recipientUserId: userId,
        payloadJson: { visitId: review.id },
      });
      const memberView = await listNotifications(workItem, {
        ...member.authHeaders,
      });
      expect(memberView).toHaveLength(1);
      expect(memberView[0]).toMatchObject({
        recipientUserId: parseUuidV7(member.userId),
        payloadJson: { visitId: review.id },
      });
    },
    30_000,
  );

  serialTest(
    "a person-started run's decision wait notifies only its own people",
    async () => {
      const { headers, userId } = harness.requireSetup();
      const member = await addMember();
      const { executionId, workItemId } =
        await harness.startRun(decisionDocument());
      const workItem = parseUuidV7(workItemId);

      await harness.complete(await harness.claimOne(workItemId), "succeeded");

      const ownerView = await listNotifications(workItem, headers);
      expect(
        ownerView.map((notification) => [
          notification.pipelineExecutionId,
          notification.recipientUserId,
        ]),
      ).toEqual([[executionId, userId]]);
      expect(
        await listNotifications(workItem, { ...member.authHeaders }),
      ).toEqual([]);
    },
    30_000,
  );
});

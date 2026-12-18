import { describe, expect, vi } from "bun:test";
import { concurrentTest } from "tests/utils";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import type { DbExecutor } from "@/lib/db/db-executor";
import type { NotificationDeliveryEntity } from "@/notifications/notification-delivery/domain/notification-delivery-entity";
import { notificationChannelSchema } from "@/notifications/notification-delivery/contracts/notification-delivery-contracts";
import {
  parseNotificationSignalItems,
  type NotificationSignalItem,
} from "@/notifications/user-notification/contracts/notification-signal-contracts";
import {
  createUserNotificationsFromTaskResult,
  type CreateUserNotificationsDeps,
} from "@/notifications/user-notification/application/create-user-notifications-from-task-result";
import type { UserNotificationEntity } from "@/notifications/user-notification/domain/user-notification-entity";

const setup = () => {
  const taskId = createUuidV7();
  const deliveries: NotificationDeliveryEntity[] = [];
  const updateStatus = vi.fn(() => Promise.resolve());
  const deps = {
    notificationRepo: {
      create: (notification: UserNotificationEntity) =>
        Promise.resolve(notification),
      updateStatus,
    },
    deliveryRepo: {
      create: (delivery: NotificationDeliveryEntity) => {
        deliveries.push(delivery);
        return Promise.resolve(delivery);
      },
      save: () => Promise.resolve(),
    },
    adapterRegistry: {
      get: () => ({
        channel: "in_app",
        deliver: () => Promise.resolve({ externalId: null, externalUrl: null }),
      }),
    },
    provenanceReader: {
      resolveFromTaskRun: () =>
        Promise.resolve({
          projectId: createUuidV7(),
          taskId,
          workItemId: createUuidV7(),
          pipelineExecutionId: null,
        }),
    },
    commentArtifactReader: {},
  } as unknown as CreateUserNotificationsDeps;
  return { taskId, deliveries, updateStatus, deps };
};

describe("createUserNotificationsFromTaskResult", () => {
  concurrentTest(
    "keeps in-app delivery when a deployed step suggests email",
    async () => {
      const { taskId, deliveries, updateStatus, deps } = setup();

      await createUserNotificationsFromTaskResult(
        {
          id: taskId,
          resultJson: {
            $scarn_notifications_v1: [
              {
                kind: "result_ready",
                title: "Ready",
                body: "Review the result.",
                priority: "normal",
                suggestedChannels: ["in_app", "email"],
              },
            ],
          },
        },
        deps,
        {} as DbExecutor,
      );

      expect(deliveries.map(({ channel }) => channel)).toEqual(["in_app"]);
      expect(updateStatus).toHaveBeenCalledWith(
        deliveries[0]?.notificationId,
        "delivered",
        expect.anything(),
      );
    },
  );

  for (const wantsComment of [false, true]) {
    concurrentTest(
      wantsComment
        ? "ignores email/slack suggestions while keeping a pending comment draft"
        : "ignores email/slack suggestions and marks in-app-only notification delivered",
      async () => {
        const { taskId, deliveries, updateStatus, deps } = setup();

        await createUserNotificationsFromTaskResult(
          {
            id: taskId,
            resultJson: {
              $scarn_notifications_v1: [
                {
                  kind: "result_ready",
                  title: "Ready",
                  body: "Review the result.",
                  priority: "normal",
                  suggestedChannels: [
                    "email",
                    "slack",
                    "future_channel",
                    ...(wantsComment ? ["work_item_platform_comment"] : []),
                  ],
                },
              ],
            },
          },
          deps,
          {} as DbExecutor,
        );

        expect(deliveries.map(({ channel }) => channel)).toEqual(
          wantsComment ? ["in_app", "work_item_platform_comment"] : ["in_app"],
        );
        expect(deliveries.every(({ status }) => status === "pending")).toBe(
          true,
        );
        expect(updateStatus).toHaveBeenCalledWith(
          deliveries[0]?.notificationId,
          wantsComment ? "pending" : "delivered",
          expect.anything(),
        );
      },
    );
  }
});

describe("notification channel contracts", () => {
  concurrentTest(
    "parses unknown suggestions without losing other notifications",
    () => {
      const items = [
        {
          kind: "result_ready",
          body: "Legacy step result",
          priority: "normal",
          suggestedChannels: ["in_app", "email", "slack", "future_channel"],
        },
        {
          kind: "warning",
          body: "Another notification",
          priority: "high",
        },
    ] satisfies [NotificationSignalItem, NotificationSignalItem];

      expect(parseNotificationSignalItems(items)).toEqual(items);
      expect(
        parseNotificationSignalItems([
          { ...items[0], suggestedChannels: [42] },
        ]),
      ).toBeUndefined();
    },
  );

  concurrentTest(
    "supports only in-app and platform-comment delivery channels",
    () => {
      expect(notificationChannelSchema.options).toEqual([
        "in_app",
        "work_item_platform_comment",
      ]);
      for (const channel of ["email", "slack", "future_channel"]) {
        expect(notificationChannelSchema.safeParse(channel).success).toBe(
          false,
        );
      }
    },
  );
});

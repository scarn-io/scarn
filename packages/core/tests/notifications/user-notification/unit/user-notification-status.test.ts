import { describe, expect, test } from "bun:test";
import { UserNotificationEntity } from "@/notifications/user-notification/domain/user-notification-entity";

describe("UserNotificationEntity.deriveStatus", () => {
  test("pending with no deliveries", () => {
    expect(UserNotificationEntity.deriveStatus([])).toBe("pending");
  });

  test("pending while any delivery is still pending", () => {
    expect(UserNotificationEntity.deriveStatus(["sent", "pending"])).toBe(
      "pending",
    );
  });

  test("delivered when all attempted channels succeeded", () => {
    expect(UserNotificationEntity.deriveStatus(["sent", "sent"])).toBe(
      "delivered",
    );
  });

  test("partially_delivered when some sent and some suppressed", () => {
    expect(UserNotificationEntity.deriveStatus(["sent", "suppressed"])).toBe(
      "partially_delivered",
    );
  });

  test("partially_delivered when some sent and some failed", () => {
    expect(UserNotificationEntity.deriveStatus(["sent", "failed"])).toBe(
      "partially_delivered",
    );
  });

  test("suppressed when all channels suppressed", () => {
    expect(UserNotificationEntity.deriveStatus(["suppressed"])).toBe(
      "suppressed",
    );
  });

  test("failed when all attempts failed", () => {
    expect(UserNotificationEntity.deriveStatus(["failed"])).toBe("failed");
  });
});

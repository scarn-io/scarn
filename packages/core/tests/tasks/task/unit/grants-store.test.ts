import { describe, expect, test } from "bun:test";
import { chatGrantRefusals } from "@/conversations/chat-config/domain/chat-config";
import {
  requestedGrantRefusals,
  taskGrants,
  workItemScopedGrants,
} from "@/tasks/task/domain/grants";
import {
  grantKey,
  grantKindRefusals,
  grantSchema,
  type Grant,
} from "@/tasks/task/contracts/grants";

const writeDigest: Grant = {
  resource: "store",
  action: "write",
  namespace: "digest",
};

describe("store grants", () => {
  test("parse with a valid namespace and refuse an invalid one", () => {
    expect(grantSchema.safeParse(writeDigest).success).toBe(true);
    expect(
      grantSchema.safeParse({ ...writeDigest, namespace: "Not Valid" }).success,
    ).toBe(false);
    expect(
      grantSchema.safeParse({ ...writeDigest, action: "delete" }).success,
    ).toBe(false);
  });

  test("are keyed by action and namespace", () => {
    expect(grantKey(writeDigest)).toBe("store:write:digest");
    expect(grantKey({ ...writeDigest, action: "read" })).not.toBe(
      grantKey(writeDigest),
    );
  });

  test("are for code steps only", () => {
    expect(grantKindRefusals("code", [writeDigest])).toEqual([]);
    expect(grantKindRefusals("agent", [writeDigest])).toHaveLength(1);
    expect(requestedGrantRefusals([writeDigest], { chat: false })).toHaveLength(
      1,
    );
    expect(chatGrantRefusals([writeDigest])).toHaveLength(1);
  });

  test("are kept for a Task with or without a work item", () => {
    expect(taskGrants([writeDigest], { workItemId: null })).toEqual([
      writeDigest,
    ]);
    expect(taskGrants([writeDigest], { workItemId: "wi" })).toContainEqual(
      writeDigest,
    );
    expect(workItemScopedGrants([writeDigest])).toEqual([]);
  });
});

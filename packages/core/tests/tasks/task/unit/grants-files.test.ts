import { describe, expect, test } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { chatGrantRefusals } from "@/conversations/chat-config/domain/chat-config";
import {
  approvalRefusals,
  newGrantRequest,
} from "@/tasks/grant-request/domain/grant-request";
import {
  filesGrantsOf,
  grantsNotHeld,
  mergeGrants,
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

const writeReports: Grant = {
  resource: "files",
  action: "write",
  path: "/reports",
};
const overwriteReports: Grant = { ...writeReports, overwrite: true };

describe("files grants", () => {
  test("parse with a folder path and refuse an invalid or reserved one", () => {
    expect(grantSchema.safeParse(writeReports).success).toBe(true);
    expect(grantSchema.safeParse(overwriteReports).success).toBe(true);
    for (const path of ["/", "/a/b c", "/reports/2026.11"]) {
      expect(
        grantSchema.safeParse({ resource: "files", action: "read", path })
          .success,
      ).toBe(true);
    }
    for (const path of [
      "reports",
      "/reports/",
      "/a/../b",
      "/runs",
      "/runs/x",
    ]) {
      expect(
        grantSchema.safeParse({ resource: "files", action: "read", path })
          .success,
      ).toBe(false);
    }
    expect(
      grantSchema.safeParse({ ...writeReports, action: "create" }).success,
    ).toBe(false);
  });

  test("are keyed by action and path", () => {
    expect(grantKey(writeReports)).toBe("files:write:/reports");
    expect(grantKey(overwriteReports)).toBe(grantKey(writeReports));
    expect(grantKey({ ...writeReports, action: "read" })).not.toBe(
      grantKey(writeReports),
    );
  });

  test("are for code and agent steps, and agents may ask for them", () => {
    expect(grantKindRefusals("code", [writeReports])).toEqual([]);
    expect(grantKindRefusals("agent", [writeReports])).toEqual([]);
    expect(grantKindRefusals("user_defined", [writeReports])).toEqual([]);
    expect(grantKindRefusals("mcp_tool", [writeReports])).toHaveLength(1);
    expect(requestedGrantRefusals([writeReports], { chat: false })).toEqual([]);
    expect(requestedGrantRefusals([writeReports], { chat: true })).toHaveLength(
      1,
    );
    expect(chatGrantRefusals([writeReports])).toHaveLength(1);
  });

  test("are kept for a Task with or without a work item", () => {
    expect(taskGrants([writeReports], { workItemId: null })).toEqual([
      writeReports,
    ]);
    expect(taskGrants([writeReports], { workItemId: "wi" })).toContainEqual(
      writeReports,
    );
    expect(workItemScopedGrants([writeReports])).toEqual([]);
  });

  test("are read into the files actor's grants without their resource", () => {
    expect(
      filesGrantsOf([
        overwriteReports,
        { resource: "store", action: "read", namespace: "digest" },
        { resource: "workItem", action: "read", scope: "self" },
      ]),
    ).toEqual([{ action: "write", path: "/reports", overwrite: true }]);
  });

  test("overwrite is added by a merge and still asked for when not held", () => {
    expect(mergeGrants([writeReports], [overwriteReports])).toEqual([
      overwriteReports,
    ]);
    expect(mergeGrants([overwriteReports], [writeReports])).toEqual([
      overwriteReports,
    ]);
    expect(grantsNotHeld([writeReports], [overwriteReports])).toEqual([
      overwriteReports,
    ]);
    expect(grantsNotHeld([overwriteReports], [writeReports])).toEqual([]);
  });

  test("an approval may drop overwrite but not add it, and names the folder", () => {
    const request = (requested: Grant[]) =>
      newGrantRequest({
        projectId: createUuidV7(),
        taskId: createUuidV7(),
        taskRunId: createUuidV7(),
        reason: "Needs reports",
        requested,
        now: new Date(),
      });

    expect(
      approvalRefusals(request([overwriteReports]), [writeReports]),
    ).toEqual([]);
    expect(
      approvalRefusals(request([writeReports]), [overwriteReports]),
    ).toEqual([
      "write on files under /reports (with overwrite) isn't covered by a requested grant",
    ]);
    expect(
      approvalRefusals(request([writeReports]), [
        { resource: "files", action: "delete", path: "/reports" },
      ]),
    ).toEqual([
      "delete on files under /reports isn't covered by a requested grant",
    ]);
  });
});

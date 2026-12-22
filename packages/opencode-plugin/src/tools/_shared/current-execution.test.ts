import { describe, expect, test } from "bun:test";
import {
  loadCurrentExecutionInfo,
  type FilesGrant,
  type Grant,
} from "./current-execution";
import { workItemTestWorkspace } from "./work-item-test-workspace";

// eslint-disable-next-line local/no-unknown-parameter-type -- tests feed it junk on purpose
async function loadGrants(grants: unknown) {
  const workspacePath = await workItemTestWorkspace({ grants });
  return (await loadCurrentExecutionInfo(workspacePath)).grants;
}

describe("loadCurrentExecutionInfo grants", () => {
  test.concurrent("reads valid grants", async () => {
    const grants: Grant[] = [
      { resource: "workItem", action: "read", scope: "self" },
      { resource: "workItem", action: "close", scope: "children" },
      {
        resource: "workItem",
        action: "label",
        scope: "self",
        labels: ["bug"],
      },
      {
        resource: "workItem",
        action: "create",
        scope: "children",
        labels: ["task"],
      },
    ];

    expect(await loadGrants(grants)).toEqual(grants);
  });

  test.concurrent("treats missing grants as none", async () => {
    expect(await loadGrants(undefined)).toEqual([]);
    expect(await loadGrants("read")).toEqual([]);
  });

  test.concurrent("drops entries that aren't grants", async () => {
    const read: Grant = { resource: "workItem", action: "read", scope: "self" };

    expect(
      await loadGrants([
        read,
        "read",
        null,
        { resource: "project", action: "read", scope: "self" },
        { resource: "workItem", action: "delete", scope: "self" },
        { resource: "workItem", action: "read", scope: "siblings" },
        { resource: "workItem", action: "label", scope: "self" },
        { resource: "workItem", action: "label", scope: "self", labels: [1] },
        {
          resource: "workItem",
          action: "create",
          scope: "self",
          labels: [],
        },
      ]),
    ).toEqual([read]);
  });

  test.concurrent("ignores the old workItemPermissions field", async () => {
    const workspacePath = await workItemTestWorkspace({
      grants: undefined,
      workItemPermissions: ["self", "children"],
    });

    expect((await loadCurrentExecutionInfo(workspacePath)).grants).toEqual([]);
  });
});

describe("loadCurrentExecutionInfo repoWrite", () => {
  test.concurrent(
    "reads the repo grant apart from the work item grants",
    async () => {
      const read: Grant = {
        resource: "workItem",
        action: "read",
        scope: "project",
      };
      const info = await loadCurrentExecutionInfo(
        await workItemTestWorkspace({
          grants: [read, { resource: "repo", action: "write", scope: "self" }],
        }),
      );

      expect(info.repoWrite).toBe(true);
      expect(info.grants).toEqual([read]);
    },
  );

  test.concurrent("is false without the repo grant", async () => {
    const info = await loadCurrentExecutionInfo(await workItemTestWorkspace());

    expect(info.repoWrite).toBe(false);
  });
});

describe("loadCurrentExecutionInfo filesGrants", () => {
  test.concurrent(
    "reads files grants apart from the work item grants",
    async () => {
      const read: Grant = {
        resource: "workItem",
        action: "read",
        scope: "self",
      };
      const filesGrants: FilesGrant[] = [
        { resource: "files", action: "read", path: "/inputs" },
        {
          resource: "files",
          action: "write",
          path: "/reports",
          overwrite: true,
        },
        { resource: "files", action: "write", path: "/drafts" },
        { resource: "files", action: "delete", path: "/" },
      ];
      const info = await loadCurrentExecutionInfo(
        await workItemTestWorkspace({ grants: [read, ...filesGrants] }),
      );

      expect(info.filesGrants).toEqual(filesGrants);
      expect(info.grants).toEqual([read]);
    },
  );

  test.concurrent("drops entries that aren't files grants", async () => {
    const info = await loadCurrentExecutionInfo(
      await workItemTestWorkspace({
        grants: [
          { resource: "files", action: "read", path: "/runs/x" },
          { resource: "files", action: "read", path: "reports" },
          { resource: "files", action: "create", path: "/reports" },
          { resource: "files", action: "read" },
          { resource: "store", action: "read", namespace: "digest" },
        ],
      }),
    );

    expect(info.filesGrants).toEqual([]);
  });

  test.concurrent("treats missing grants as none", async () => {
    const info = await loadCurrentExecutionInfo(await workItemTestWorkspace());

    expect(info.filesGrants).toEqual([]);
  });
});

describe("loadCurrentExecutionInfo grantRequests", () => {
  test.concurrent("reads grantRequests and turnsRemaining", async () => {
    const info = await loadCurrentExecutionInfo(
      await workItemTestWorkspace({ grantRequests: true }),
    );

    expect(info.grantRequests).toBe(true);
    expect(info.turnsRemaining).toBe(3);
  });

  test.concurrent("treats a missing grantRequests as false", async () => {
    const info = await loadCurrentExecutionInfo(await workItemTestWorkspace());

    expect(info.grantRequests).toBe(false);
  });
});

describe("loadCurrentExecutionInfo conversationId", () => {
  test.concurrent("reads a Chat's conversationId", async () => {
    const info = await loadCurrentExecutionInfo(
      await workItemTestWorkspace({ conversationId: "conversation-1" }),
    );

    expect(info.conversationId).toBe("conversation-1");
  });

  test.concurrent(
    "treats a missing conversationId (an older worker) as null",
    async () => {
      const info = await loadCurrentExecutionInfo(
        await workItemTestWorkspace(),
      );

      expect(info.conversationId).toBeNull();
    },
  );
});

import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import { GRANT_REQUEST_RELATIVE_PATH } from "@scarn/sdk/contracts/grant-request";
import {
  REQUEST_RECORDED_MESSAGE,
  requestAccess,
  requestAccessDescription,
} from "./scarn-request-access";
import {
  grant,
  workItemTestWorkspace,
} from "./_shared/work-item-test-workspace";

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readRequest(workspacePath: string): Promise<unknown> {
  return JSON.parse(
    await readFile(
      path.join(workspacePath, GRANT_REQUEST_RELATIVE_PATH),
      "utf8",
    ),
  );
}

const workspace = (overrides: Record<string, unknown> = {}) =>
  workItemTestWorkspace({
    grants: [grant("read", "self")],
    grantRequests: true,
    ...overrides,
  });

describe("requestAccess for files grants", () => {
  const readInputs = { resource: "files", action: "read", path: "/inputs" };
  const writeReports = {
    resource: "files",
    action: "write",
    path: "/reports",
    overwrite: true,
  };

  test.concurrent(
    "a Task may ask for files grants alongside work item grants",
    async () => {
      const workspacePath = await workspace();

      expect(
        await requestAccess(workspacePath, {
          reason: "To read the inputs and save the report.",
          grants: [
            readInputs,
            writeReports,
            { action: "comment", scope: "self" },
          ],
        }),
      ).toBe(REQUEST_RECORDED_MESSAGE);
      expect(await readRequest(workspacePath)).toEqual({
        reason: "To read the inputs and save the report.",
        grants: [
          readInputs,
          writeReports,
          { resource: "workItem", action: "comment", scope: "self" },
        ],
      });
    },
  );

  test.concurrent("may ask to overwrite where it may only create", async () => {
    const workspacePath = await workspace({
      grants: [
        grant("read", "self"),
        { resource: "files", action: "write", path: "/reports" },
      ],
    });

    expect(
      await requestAccess(workspacePath, {
        reason: "To replace last week's report.",
        grants: [writeReports],
      }),
    ).toBe(REQUEST_RECORDED_MESSAGE);
  });

  const REFUSED: {
    name: string;
    workspace: () => Promise<string>;
    grants: unknown[];
    message: RegExp;
  }[] = [
    {
      name: "files grants in a chat",
      workspace: () =>
        workspace({
          workItemId: null,
          grants: [grant("read", "project")],
          turnsRemaining: null,
          conversationId: "conversation-1",
        }),
      grants: [readInputs],
      message: /chat may only ask for write on repo/,
    },
    {
      name: "a folder under /runs",
      workspace: () => workspace(),
      grants: [{ resource: "files", action: "read", path: "/runs/x" }],
      message: /grants\[0\].*folder path/,
    },
    {
      name: "a files grant with an unknown action",
      workspace: () => workspace(),
      grants: [{ resource: "files", action: "create", path: "/reports" }],
      message: /grants\[0\]/,
    },
    {
      name: "a files grant a held folder above already covers",
      workspace: () =>
        workspace({
          grants: [
            grant("read", "self"),
            { resource: "files", action: "delete", path: "/" },
          ],
        }),
      grants: [writeReports],
      message:
        /already hold this: Read, write and replace project files under `\/reports`\./,
    },
  ];

  for (const { name, workspace: make, grants, message } of REFUSED) {
    test.concurrent(`refuses ${name} without writing`, async () => {
      const workspacePath = await make();

      expect(
        await requestAccess(workspacePath, { reason: "Why.", grants }),
      ).toMatch(message);
      expect(
        await exists(path.join(workspacePath, GRANT_REQUEST_RELATIVE_PATH)),
      ).toBe(false);
    });
  }
});

describe("requestAccessDescription for files grants", () => {
  test("offers files grants and shows held ones", () => {
    const description = requestAccessDescription({
      grants: [],
      repoWrite: false,
      conversationId: null,
      filesGrants: [{ resource: "files", action: "read", path: "/inputs" }],
    });

    expect(description).toContain('(`resource: "files"`, a `path`');
    expect(description).toContain(
      "You already hold:\n- Read project files under `/inputs`.",
    );
  });

  test("a chat isn't offered files grants", () => {
    const description = requestAccessDescription({
      grants: [],
      filesGrants: [],
      repoWrite: false,
      conversationId: "conversation-1",
    });

    expect(description).not.toContain('`resource: "files"`');
  });
});

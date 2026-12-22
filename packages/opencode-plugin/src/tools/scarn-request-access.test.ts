import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import { GRANT_REQUEST_RELATIVE_PATH } from "@scarn/sdk/contracts/grant-request";
import {
  NO_TURNS_LEFT_MESSAGE,
  REQUEST_RECORDED_MESSAGE,
  canRequestAccess,
  createScarnRequestAccessTool,
  requestAccess,
  requestAccessDescription,
  type RequestAccessContext,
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

describe("requestAccess", () => {
  test.concurrent(
    "writes the request in the yield's shape and tells the agent to end its turn",
    async () => {
      const workspacePath = await workspace();

      const result = await requestAccess(workspacePath, {
        reason: "  I need to label the item as a bug.  ",
        grants: [{ action: "label", scope: "self", labels: ["bug"] }],
      });

      expect(result).toBe(REQUEST_RECORDED_MESSAGE);
      expect(await readRequest(workspacePath)).toEqual({
        reason: "I need to label the item as a bug.",
        grants: [
          {
            resource: "workItem",
            action: "label",
            scope: "self",
            labels: ["bug"],
          },
        ],
      });
    },
  );

  test.concurrent("a second call replaces the first request", async () => {
    const workspacePath = await workspace();

    await requestAccess(workspacePath, {
      reason: "First.",
      grants: [{ action: "comment", scope: "self" }],
    });
    await requestAccess(workspacePath, {
      reason: "Second.",
      grants: [{ action: "close", scope: "self" }],
    });

    expect(await readRequest(workspacePath)).toEqual({
      reason: "Second.",
      grants: [{ resource: "workItem", action: "close", scope: "self" }],
    });
  });

  const REFUSED_CASES: {
    name: string;
    input: { reason?: unknown; grants?: unknown };
    message: RegExp;
  }[] = [
    {
      name: "no grants",
      input: { reason: "Why.", grants: [] },
      message: /at least one grant/,
    },
    {
      name: "a missing reason",
      input: { reason: " ", grants: [{ action: "close", scope: "self" }] },
      message: /`reason`/,
    },
    {
      name: "an unknown action",
      input: { reason: "Why.", grants: [{ action: "delete", scope: "self" }] },
      message: /grants\[0\]/,
    },
    {
      name: "a label grant without labels",
      input: { reason: "Why.", grants: [{ action: "label", scope: "self" }] },
      message: /grants\[0\]/,
    },
    {
      name: "comment on project",
      input: {
        reason: "Why.",
        grants: [{ action: "comment", scope: "project" }],
      },
      message: /grants\[0\]/,
    },
    {
      name: "update on project, which only code steps hold",
      input: {
        reason: "Why.",
        grants: [{ action: "update", scope: "project" }],
      },
      message: /code steps only/,
    },
    {
      name: "a grant the Task already holds",
      input: { reason: "Why.", grants: [{ action: "read", scope: "self" }] },
      message: /already hold/,
    },
  ];

  for (const { name, input, message } of REFUSED_CASES) {
    test.concurrent(`refuses ${name} without writing`, async () => {
      const workspacePath = await workspace();

      expect(await requestAccess(workspacePath, input)).toMatch(message);
      expect(
        await exists(path.join(workspacePath, GRANT_REQUEST_RELATIVE_PATH)),
      ).toBe(false);
    });
  }

  test.concurrent(
    "keeps labels the Task doesn't hold yet on a held grant",
    async () => {
      const workspacePath = await workspace({
        grants: [grant("label", "self", ["bug"])],
      });

      expect(
        await requestAccess(workspacePath, {
          reason: "Why.",
          grants: [{ action: "label", scope: "self", labels: ["bug", "ui"] }],
        }),
      ).toBe(REQUEST_RECORDED_MESSAGE);
      expect(
        await requestAccess(workspacePath, {
          reason: "Why.",
          grants: [{ action: "label", scope: "self", labels: ["bug"] }],
        }),
      ).toMatch(/already hold/);
    },
  );

  test.concurrent("refuses when no turns are left", async () => {
    const workspacePath = await workspace({ turnsRemaining: 0 });

    expect(
      await requestAccess(workspacePath, {
        reason: "Why.",
        grants: [{ action: "close", scope: "self" }],
      }),
    ).toBe(NO_TURNS_LEFT_MESSAGE);
    expect(
      await exists(path.join(workspacePath, GRANT_REQUEST_RELATIVE_PATH)),
    ).toBe(false);
  });
});

describe("requestAccess for the repo grant", () => {
  const repoWrite = { resource: "repo", action: "write", scope: "self" };
  const chat = (overrides: Record<string, unknown> = {}) =>
    workspace({
      workItemId: null,
      grants: [grant("read", "project")],
      turnsRemaining: null,
      conversationId: "conversation-1",
      ...overrides,
    });

  test.concurrent("a chat may ask to push", async () => {
    const workspacePath = await chat();

    expect(
      await requestAccess(workspacePath, {
        reason: "The fix needs pushing.",
        grants: [repoWrite],
      }),
    ).toBe(REQUEST_RECORDED_MESSAGE);
    expect(await readRequest(workspacePath)).toEqual({
      reason: "The fix needs pushing.",
      grants: [repoWrite],
    });
  });

  test.concurrent(
    "a Task with turns may ask to push alongside work item grants",
    async () => {
      const workspacePath = await workspace();

      expect(
        await requestAccess(workspacePath, {
          reason: "To push the fix and comment.",
          grants: [repoWrite, { action: "comment", scope: "self" }],
        }),
      ).toBe(REQUEST_RECORDED_MESSAGE);
      expect(await readRequest(workspacePath)).toEqual({
        reason: "To push the fix and comment.",
        grants: [
          repoWrite,
          { resource: "workItem", action: "comment", scope: "self" },
        ],
      });
    },
  );

  const REFUSED: {
    name: string;
    workspace: () => Promise<string>;
    grants: unknown[];
    message: RegExp;
  }[] = [
    {
      name: "work item grants in a chat",
      workspace: () => chat(),
      grants: [{ action: "comment", scope: "self" }],
      message: /chat may only ask for write on repo/,
    },
    {
      name: "the repo grant when it is held",
      workspace: () => chat({ grants: [grant("read", "project"), repoWrite] }),
      grants: [repoWrite],
      message: /already hold this: Push to the project's repo\./,
    },
    {
      name: "a malformed repo grant",
      workspace: () => chat(),
      grants: [{ resource: "repo", action: "read", scope: "self" }],
      message: /grants\[0\].*the repo grant is/,
    },
    {
      name: "an unknown resource",
      workspace: () => workspace(),
      grants: [
        { resource: "pipelineDraft", action: "create", scope: "project" },
      ],
      message: /`resource` must be/,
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

const context = (
  overrides: Partial<RequestAccessContext> = {},
): RequestAccessContext => ({
  grants: [],
  filesGrants: [],
  repoWrite: false,
  conversationId: null,
  ...overrides,
});

describe("requestAccessDescription", () => {
  test("lists what may be asked for and what is held", () => {
    const description = requestAccessDescription(
      context({ grants: [grant("read", "self")] }),
    );

    expect(description).toContain(
      "- `close` on `children`: Close its child work items.",
    );
    expect(description).toContain("- `create` on `project`:");
    expect(description).not.toContain("`update` on `project`");
    expect(description).toContain("You already hold:\n- Read your work item.");
  });

  test("offers the repo grant, saying to ask when you need to push and can't", () => {
    const description = requestAccessDescription(context());

    expect(description).toContain(
      "- `write` on `repo` (`resource: \"repo\"`, scope `self`): Push to the project's repo. Ask for it when you need to push and can't.",
    );
  });

  test("a chat is offered only the repo grant", () => {
    const description = requestAccessDescription(
      context({ conversationId: "conversation-1" }),
    );

    expect(description).toContain("- `write` on `repo`");
    expect(description).not.toContain("- `close` on `children`");
    expect(description).toContain("a new turn starts");
  });

  test("the repo grant isn't offered once held, and shows as held", () => {
    const description = requestAccessDescription(context({ repoWrite: true }));

    expect(description).not.toContain("- `write` on `repo`");
    expect(description).toContain(
      "You already hold:\n- Push to the project's repo.",
    );
  });

  test("is the tool's description", () => {
    const tool = createScarnRequestAccessTool("/workspace", context());

    expect(tool.description).toBe(requestAccessDescription(context()));
    expect(tool.description).toContain("You already hold:\n- Nothing.");
  });
});

describe("canRequestAccess", () => {
  test("is false only for a chat that already holds the repo grant", () => {
    expect(canRequestAccess(context())).toBe(true);
    expect(canRequestAccess(context({ repoWrite: true }))).toBe(true);
    expect(canRequestAccess(context({ conversationId: "c" }))).toBe(true);
    expect(
      canRequestAccess(context({ conversationId: "c", repoWrite: true })),
    ).toBe(false);
  });
});

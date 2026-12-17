import { writeFile } from "node:fs/promises";
import { describe, expect, test } from "bun:test";
import { buildGrantRequestPath } from "@scarn/sdk/contracts/grant-request";
import { decideTurnEnd } from "../../../../src/work/task-run/application/process-project-work-turn-end";
import {
  createHarness,
  createStartedTask,
  createWorkspace,
  writeExecutionInfo,
} from "./helpers/monitor-turn-end-harness";

async function decide(input: {
  conversation: boolean;
  grantRequests: boolean;
  withRequestFile: boolean;
}) {
  const workspacePath = await createWorkspace();
  await writeExecutionInfo(workspacePath, {
    conversation: input.conversation,
    turnsRemaining: null,
    grantRequests: input.grantRequests,
  });
  if (input.withRequestFile) {
    await writeFile(
      buildGrantRequestPath(workspacePath),
      JSON.stringify({ reason: "Need to close it.", grants: [] }),
    );
  }
  const startedTask = createStartedTask(workspacePath, () =>
    Promise.resolve({ pushed: true }),
  );
  const harness = createHarness(startedTask, { finalText: "Asked for access." });
  return await decideTurnEnd({
    deps: harness.deps,
    startedTask,
    server: {
      baseUrl: "http://127.0.0.1:4096",
      password: "test-password",
      workspaceFolder: "/workspaces/repo",
    },
    agentSessionId: "agent-session-id",
    state: { lastTurnPrompted: false, graceWaitedMs: 0 },
    graceMs: 0,
    mask: (text) => text,
    logger: { debug: () => {}, log: () => {}, error: () => {} },
  });
}

describe("decideTurnEnd — a default-mode Task's grant request", () => {
  test.concurrent(
    "hands over a chat that may ask for grants and recorded a request",
    async () => {
      expect(
        await decide({
          conversation: true,
          grantRequests: true,
          withRequestFile: true,
        }),
      ).toEqual({
        kind: "hand-over",
        message: "Asked for access.",
        endsRun: true,
      });
    },
  );

  test.concurrent("ends such a chat when no request was recorded", async () => {
    expect(
      await decide({
        conversation: true,
        grantRequests: true,
        withRequestFile: false,
      }),
    ).toEqual({ kind: "end", summary: "Asked for access." });
  });

  test.concurrent(
    "ends a chat that may not ask for grants, ignoring a stray request file",
    async () => {
      expect(
        await decide({
          conversation: true,
          grantRequests: false,
          withRequestFile: true,
        }),
      ).toEqual({ kind: "end", summary: "Asked for access." });
    },
  );

  test.concurrent(
    "takes the missing-findings path for a step with a schema, even with a request file",
    async () => {
      expect(
        await decide({
          conversation: false,
          grantRequests: true,
          withRequestFile: true,
        }),
      ).toEqual({ kind: "missing-findings" });
    },
  );
});

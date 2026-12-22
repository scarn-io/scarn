import { describe, expect, test } from "bun:test";
import type { Plugin } from "@opencode/plugin";
import type { Info as ToolInfo } from "@opencode/plugin/promise/tool";
import ScarnOpencodePlugin from "./plugin";
import {
  SCARN_LIST_TOOLS_METHOD,
  SCARN_RPC_ID,
  type ScarnListToolsOutput,
} from "./scarn-rpc";
import { SCARN_FINISH_TASK_TOOL } from "./tools/scarn-finish-task";
import { SCARN_SUBMIT_ARTIFACT_TOOL } from "./tools/scarn-submit-artifact";
import { SCARN_SUBMIT_STEP_FINDINGS_TOOL } from "./tools/scarn-submit-step-findings";
import {
  ALL_GRANTS,
  grant,
  workItemTestWorkspace,
} from "./tools/_shared/work-item-test-workspace";
import { SCARN_CREATE_WORK_ITEM_TOOL } from "./tools/scarn-create-work-item";
import { SCARN_GET_WORK_ITEM_TOOL } from "./tools/scarn-get-work-item";
import { SCARN_REQUEST_ACCESS_TOOL } from "./tools/scarn-request-access";
import { SCARN_GET_TASK_TOOL } from "./tools/scarn-get-task";
import { SCARN_SAVE_PIPELINE_DRAFT_TOOL } from "./tools/scarn-save-pipeline-draft";
import { SCARN_GET_TASK_TRANSCRIPT_TOOL } from "./tools/scarn-get-task-transcript";
import {
  SCARN_FILES_DOWNLOAD_TOOL,
  SCARN_FILES_LIST_TOOL,
  SCARN_FILES_READ_TOOL,
} from "./tools/scarn-files-read-tools";
import {
  SCARN_FILES_DELETE_TOOL,
  SCARN_FILES_MOVE_TOOL,
  SCARN_FILES_WRITE_TOOL,
} from "./tools/scarn-files-write-tools";
import {
  SCARN_BLOCK_WORK_ITEM_TOOL,
  SCARN_CLOSE_WORK_ITEM_TOOL,
  SCARN_COMMENT_ON_WORK_ITEM_TOOL,
  SCARN_LABEL_WORK_ITEM_TOOL,
  SCARN_SET_WORK_ITEM_DESCRIPTION_TOOL,
} from "./tools/scarn-work-item-change-tools";

const BASE_TOOLS = [
  "playwright-trace-analyzer",
  SCARN_SUBMIT_ARTIFACT_TOOL,
  SCARN_SUBMIT_STEP_FINDINGS_TOOL,
];

const TASK_READ_TOOLS = [SCARN_GET_TASK_TOOL, SCARN_GET_TASK_TRANSCRIPT_TOOL];

/** A run's tools without API access, when its Task takes turns. */
const OFFLINE_RUN_TOOLS = [...BASE_TOOLS, SCARN_FINISH_TASK_TOOL];

/**
 * A run's tools when its Task takes turns and it can reach the API, as
 * `workItemTestWorkspace`'s does.
 */
const RUN_TOOLS = [...OFFLINE_RUN_TOOLS, ...TASK_READ_TOOLS];

const ALL_WORK_ITEM_TOOLS = [
  SCARN_BLOCK_WORK_ITEM_TOOL,
  SCARN_CLOSE_WORK_ITEM_TOOL,
  SCARN_COMMENT_ON_WORK_ITEM_TOOL,
  SCARN_CREATE_WORK_ITEM_TOOL,
  SCARN_GET_WORK_ITEM_TOOL,
  SCARN_LABEL_WORK_ITEM_TOOL,
  SCARN_SET_WORK_ITEM_DESCRIPTION_TOOL,
];

async function registeredToolNames(directory: string): Promise<string[]> {
  const { context, added } = createFakeContext(directory);
  await ScarnOpencodePlugin.setup(context);
  return added.map((tool) => tool.name).sort();
}

type RegisteredRpc = {
  definition: { id: string; methods: Record<string, unknown> };
  handlers: Record<string, (input: object) => Promise<ScarnListToolsOutput>>;
};

function createFakeContext(directory: string) {
  const added: ToolInfo[] = [];
  const rpcs: RegisteredRpc[] = [];
  const registration = { dispose: () => Promise.resolve() };

  const context = {
    location: { directory },
    tool: {
      transform: (
        callback: (editor: { add(tool: ToolInfo): void }) => void,
      ) => {
        callback({ add: (tool) => added.push(tool) });
        return Promise.resolve(registration);
      },
      list: () =>
        Promise.resolve(added.map((tool) => ({ ...tool, id: tool.name }))),
    },
    rpc: {
      register: (
        definition: RegisteredRpc["definition"],
        handlers: RegisteredRpc["handlers"],
      ) => {
        rpcs.push({ definition, handlers });
        return Promise.resolve(registration);
      },
    },
  };

  return {
    context: context as unknown as Plugin.Context,
    added,
    rpcs,
  };
}

describe("ScarnOpencodePlugin", () => {
  test("setup registers the Scarn tools outside Code Mode", async () => {
    const { context, added } = createFakeContext("/workspace");

    await ScarnOpencodePlugin.setup(context);

    expect(ScarnOpencodePlugin.id).toBe("scarn");
    expect(added.map((tool) => tool.name).sort()).toEqual(BASE_TOOLS.sort());
    for (const tool of added) {
      expect(tool.options?.codemode).toBe(false);
      expect(tool.input).toMatchObject({ type: "object" });
    }
  });

  test("setup registers the listTools RPC reporting each tool's input schema", async () => {
    const { context, added, rpcs } = createFakeContext("/workspace");

    await ScarnOpencodePlugin.setup(context);

    expect(rpcs).toHaveLength(1);
    const [rpc] = rpcs;
    expect(rpc?.definition.id).toBe(SCARN_RPC_ID);
    const listTools = rpc?.handlers[SCARN_LIST_TOOLS_METHOD];
    expect(listTools).toBeDefined();

    const output = await listTools?.({});
    expect(output?.tools.map((tool) => tool.id).sort()).toEqual(
      added.map((tool) => tool.name).sort(),
    );
    const submit = output?.tools.find(
      (tool) => tool.id === SCARN_SUBMIT_STEP_FINDINGS_TOOL,
    );
    expect(submit?.inputSchema).toMatchObject({
      type: "object",
      required: ["findingsJson"],
    });
  });

  test("setup registers scarn-finish-task only when the Task takes turns", async () => {
    const withTurns = await workItemTestWorkspace({ grants: [] });
    const lastTurn = await workItemTestWorkspace({
      grants: [],
      turnsRemaining: 0,
    });
    const defaultMode = await workItemTestWorkspace({
      grants: [],
      turnsRemaining: null,
    });

    expect(await registeredToolNames(withTurns)).toEqual(RUN_TOOLS.sort());
    expect(await registeredToolNames(lastTurn)).toEqual(RUN_TOOLS.sort());
    expect(await registeredToolNames(defaultMode)).toEqual(
      [...BASE_TOOLS, ...TASK_READ_TOOLS].sort(),
    );
  });

  test("setup registers no work item tools for a run not on a work item", async () => {
    const directory = await workItemTestWorkspace({ workItemId: null });

    expect(await registeredToolNames(directory)).toEqual(RUN_TOOLS.sort());
  });

  test("setup registers every work item tool with every grant", async () => {
    const directory = await workItemTestWorkspace({ grants: ALL_GRANTS });

    expect(await registeredToolNames(directory)).toEqual(
      [...RUN_TOOLS, ...ALL_WORK_ITEM_TOOLS].sort(),
    );
  });

  test("setup registers the scarn-files tools its files grants allow", async () => {
    const files = (action: string, overwrite?: boolean) => ({
      resource: "files",
      action,
      path: "/reports",
      ...(overwrite === undefined ? {} : { overwrite }),
    });
    const readTools = [
      SCARN_FILES_DOWNLOAD_TOOL,
      SCARN_FILES_LIST_TOOL,
      SCARN_FILES_READ_TOOL,
    ];

    expect(
      await registeredToolNames(
        await workItemTestWorkspace({ grants: [files("read")] }),
      ),
    ).toEqual([...RUN_TOOLS, ...readTools].sort());
    expect(
      await registeredToolNames(
        await workItemTestWorkspace({ grants: [files("write", true)] }),
      ),
    ).toEqual([...RUN_TOOLS, ...readTools, SCARN_FILES_WRITE_TOOL].sort());
    expect(
      await registeredToolNames(
        await workItemTestWorkspace({ grants: [files("delete")] }),
      ),
    ).toEqual(
      [
        ...RUN_TOOLS,
        ...readTools,
        SCARN_FILES_WRITE_TOOL,
        SCARN_FILES_MOVE_TOOL,
        SCARN_FILES_DELETE_TOOL,
      ].sort(),
    );
    expect(
      await registeredToolNames(
        await workItemTestWorkspace({ grants: [files("delete")], api: null }),
      ),
    ).toEqual(OFFLINE_RUN_TOOLS.sort());
  });

  test("setup registers scarn-request-access only when the Task allows grant requests", async () => {
    const allowed = await workItemTestWorkspace({
      grants: [],
      grantRequests: true,
    });
    const refused = await workItemTestWorkspace({
      grants: [],
      grantRequests: false,
    });

    expect(await registeredToolNames(allowed)).toEqual(
      [...RUN_TOOLS, SCARN_REQUEST_ACCESS_TOOL].sort(),
    );
    expect(await registeredToolNames(refused)).toEqual(RUN_TOOLS.sort());
  });

  test("setup registers scarn-request-access in a chat until it holds the repo grant", async () => {
    const repoWrite = { resource: "repo", action: "write", scope: "self" };
    const chat = (grants: unknown[]) =>
      workItemTestWorkspace({
        workItemId: null,
        grants,
        grantRequests: true,
        conversationId: "conversation-1",
      });

    expect(await registeredToolNames(await chat([]))).toEqual(
      [...RUN_TOOLS, SCARN_REQUEST_ACCESS_TOOL].sort(),
    );
    expect(await registeredToolNames(await chat([repoWrite]))).toEqual(
      RUN_TOOLS.sort(),
    );
  });

  test("setup registers scarn-save-pipeline-draft only when the Task holds pipelineDraft:create", async () => {
    const pipelineDraftGrant = {
      resource: "pipelineDraft",
      action: "create",
      scope: "project",
    };
    const granted = await workItemTestWorkspace({
      workItemId: null,
      grants: [pipelineDraftGrant],
      conversationId: "conversation-1",
    });
    const withWorkItemGrants = await workItemTestWorkspace({
      workItemId: null,
      grants: [grant("read", "project"), pipelineDraftGrant],
      conversationId: "conversation-1",
    });
    const notGranted = await workItemTestWorkspace({
      workItemId: null,
      grants: [grant("read", "project")],
      conversationId: "conversation-1",
    });

    expect(await registeredToolNames(granted)).toEqual(
      [...RUN_TOOLS, SCARN_SAVE_PIPELINE_DRAFT_TOOL].sort(),
    );
    expect(await registeredToolNames(withWorkItemGrants)).toEqual(
      [
        ...RUN_TOOLS,
        SCARN_GET_WORK_ITEM_TOOL,
        SCARN_SAVE_PIPELINE_DRAFT_TOOL,
      ].sort(),
    );
    expect(await registeredToolNames(notGranted)).toEqual(
      [...RUN_TOOLS, SCARN_GET_WORK_ITEM_TOOL].sort(),
    );
  });

  test("setup registers the Task read tools on every run that can reach the API", async () => {
    const chat = await workItemTestWorkspace({
      workItemId: null,
      grants: [],
      conversationId: "conversation-1",
    });
    const chatWithoutApi = await workItemTestWorkspace({
      workItemId: null,
      grants: [],
      conversationId: "conversation-1",
      api: null,
    });
    const step = await workItemTestWorkspace({ workItemId: null, grants: [] });
    const stepWithoutApi = await workItemTestWorkspace({
      workItemId: null,
      grants: [],
      api: null,
    });

    expect(await registeredToolNames(chat)).toEqual(RUN_TOOLS.sort());
    expect(await registeredToolNames(step)).toEqual(RUN_TOOLS.sort());
    expect(await registeredToolNames(chatWithoutApi)).toEqual(
      OFFLINE_RUN_TOOLS.sort(),
    );
    expect(await registeredToolNames(stepWithoutApi)).toEqual(
      OFFLINE_RUN_TOOLS.sort(),
    );
  });

  test("setup registers no work item tools without grants", async () => {
    const directory = await workItemTestWorkspace({ grants: [] });

    expect(await registeredToolNames(directory)).toEqual(RUN_TOOLS.sort());
  });

  const SINGLE_GRANT_CASES = [
    { grant: grant("read", "self"), tools: [SCARN_GET_WORK_ITEM_TOOL] },
    {
      grant: grant("read", "children"),
      tools: [SCARN_GET_WORK_ITEM_TOOL],
    },
    {
      grant: grant("update", "self"),
      tools: [SCARN_SET_WORK_ITEM_DESCRIPTION_TOOL],
    },
    {
      grant: grant("comment", "children"),
      tools: [SCARN_COMMENT_ON_WORK_ITEM_TOOL],
    },
    { grant: grant("label", "self"), tools: [SCARN_LABEL_WORK_ITEM_TOOL] },
    { grant: grant("close", "self"), tools: [SCARN_CLOSE_WORK_ITEM_TOOL] },
    { grant: grant("block", "self"), tools: [SCARN_BLOCK_WORK_ITEM_TOOL] },
    {
      grant: grant("block", "children"),
      tools: [SCARN_BLOCK_WORK_ITEM_TOOL],
    },
    {
      grant: grant("create", "children"),
      tools: [SCARN_CREATE_WORK_ITEM_TOOL],
    },
  ];

  for (const { grant: granted, tools } of SINGLE_GRANT_CASES) {
    test(`setup registers ${tools.join(", ")} for ${granted.action} on ${granted.scope}`, async () => {
      const directory = await workItemTestWorkspace({ grants: [granted] });

      expect(await registeredToolNames(directory)).toEqual(
        [...RUN_TOOLS, ...tools].sort(),
      );
    });
  }
});

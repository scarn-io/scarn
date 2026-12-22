import type { Plugin } from "@opencode/plugin";
import { createScarnFinishTaskTool } from "./tools/scarn-finish-task";
import { createScarnSubmitArtifactTool } from "./tools/scarn-submit-artifact";
import { createScarnSubmitStepFindingsTool } from "./tools/scarn-submit-step-findings";
import { createPlaywrightTraceAnalyzerTool } from "./tools/playwright-trace-analyzer";
import { createWorkItemTools } from "./tools/work-item-tools";
import {
  canRequestAccess,
  createScarnRequestAccessTool,
} from "./tools/scarn-request-access";
import { createTaskReadTools } from "./tools/task-read-tools";
import { createFilesTools } from "./tools/files-tools";
import { createPipelineDraftTools } from "./tools/scarn-save-pipeline-draft";
import { tryLoadCurrentExecutionInfo } from "./tools/_shared/current-execution";
import { resolveWorktree } from "./tools/_shared/resolve-worktree";
import { SCARN_RPC_DEFINITION, describeRegisteredTools } from "./scarn-rpc";

/**
 * The Scarn OpenCode plugin: registers Scarn's tools (the work item tools,
 * `scarn-finish-task` (only for a Task that takes turns),
 * `scarn-request-access`, `scarn-save-pipeline-draft`, the Task read tools
 * and the `scarn-files-*` tools only as the run's
 * execution info at setup permits), and exposes a
 * `scarn.listTools` RPC so the worker can enumerate registered tool ids and
 * input schemas (v2 has no server route for that).
 *
 * A plain object rather than `Plugin.define(...)`: `define` is an identity
 * function, and avoiding the runtime import keeps the bundled
 * `.opencode/plugins/scarn.js` free of any module it would have to resolve
 * from the user's workspace.
 */
const ScarnOpencodePlugin: Plugin.Plugin = {
  id: "scarn",
  async setup(ctx) {
    const submitArtifactTool = await createScarnSubmitArtifactTool(
      ctx.location.directory,
    );
    const executionInfo = await tryLoadCurrentExecutionInfo(
      await resolveWorktree(ctx.location.directory),
    );
    const workItemTools = createWorkItemTools(
      ctx.location.directory,
      executionInfo,
    );
    await ctx.tool.transform((editor) => {
      editor.add(createScarnSubmitStepFindingsTool(ctx.location.directory));
      if (executionInfo !== null && executionInfo.turnsRemaining !== null) {
        editor.add(createScarnFinishTaskTool(ctx.location.directory));
      }
      editor.add(submitArtifactTool);
      editor.add(createPlaywrightTraceAnalyzerTool());
      for (const tool of workItemTools) {
        editor.add(tool);
      }
      for (const tool of createTaskReadTools(
        ctx.location.directory,
        executionInfo,
      )) {
        editor.add(tool);
      }
      for (const tool of createFilesTools(
        ctx.location.directory,
        executionInfo,
      )) {
        editor.add(tool);
      }
      for (const tool of createPipelineDraftTools(
        ctx.location.directory,
        executionInfo,
      )) {
        editor.add(tool);
      }
      if (
        executionInfo?.grantRequests === true &&
        canRequestAccess(executionInfo)
      ) {
        editor.add(
          createScarnRequestAccessTool(ctx.location.directory, executionInfo),
        );
      }
    });
    await ctx.rpc.register(SCARN_RPC_DEFINITION, {
      listTools: async () => ({
        tools: describeRegisteredTools(await ctx.tool.list()),
      }),
    });
  },
};

export default ScarnOpencodePlugin;

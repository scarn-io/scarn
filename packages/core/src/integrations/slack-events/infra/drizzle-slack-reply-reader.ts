import { eq } from "drizzle-orm";
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import { isUuidV7, parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import { pipelineRuns } from "@scarn/core/lib/db/schema";
import { readStoredPipelineRunOutput } from "@scarn/core/pipeline-executions/pipeline-run/contracts/pipeline-run-state-stored";
import type {
  SlackReplyReader,
  SlackReplyRun,
} from "../application/slack-reply-reader";

export class DrizzleSlackReplyReader implements SlackReplyReader {
  async run(runId: string): Promise<SlackReplyRun | null> {
    if (!isUuidV7(runId)) return null;
    const [row] = await getDb()
      .select({
        id: pipelineRuns.id,
        projectId: pipelineRuns.projectId,
        status: pipelineRuns.status,
        outputJson: pipelineRuns.outputJson,
        errorJson: pipelineRuns.errorJson,
        cancelledByUserId: pipelineRuns.cancelledByUserId,
        completedAt: pipelineRuns.completedAt,
      })
      .from(pipelineRuns)
      .where(eq(pipelineRuns.id, runId))
      .limit(1);
    if (!row) return null;
    const output = readStoredPipelineRunOutput(row.outputJson);
    return {
      id: parseUuidV7(row.id),
      projectId: parseUuidV7(row.projectId),
      status: row.status,
      output: output.success ? output.value : null,
      errorJson: (row.errorJson as AnyJsonValue | null) ?? null,
      cancelledByUserId:
        row.cancelledByUserId === null
          ? null
          : parseUuidV7(row.cancelledByUserId),
      completedAt: row.completedAt,
    };
  }
}

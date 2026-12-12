import { and, eq, inArray, sql } from "drizzle-orm";
import { slackThreadPermalink } from "@scarn/core/common/contracts/started-by";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { readStoredProjectIntegrationScope } from "@scarn/core/integrations/project-integration/contracts/project-integration-scope-stored";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  pipelineRuns,
  projectIntegrations,
  inboundEvents,
  inboundEventDispatches,
  slackThreads,
  automations,
} from "@scarn/core/lib/db/schema";
import type {
  SlackRunStart,
  SlackRunStartReader,
} from "../application/slack-run-start-reader";

type Row = {
  runId: string;
  teamId: string;
  channelId: string;
  threadTs: string;
  integrationId: string;
  kind: string;
  schemaVersion: number;
  externalScopeJson: unknown;
  senderName: string | null;
  alsoMatched: string[] | null;
};

const channelNameOf = (row: Row): string | null => {
  const scope = readStoredProjectIntegrationScope(row.schemaVersion, {
    kind: row.kind,
    externalScopeJson: row.externalScopeJson,
  });
  if (!scope.success || scope.value.kind !== "slack") {
    return null;
  }
  return (
    scope.value.scope.channels.find(
      (channel) => channel.channelId === row.channelId,
    )?.name ?? null
  );
};

/**
 * Each run joined to its Slack thread, the thread's integration (whose
 * scope names the channel) and, when not yet pruned, the inbound event of
 * the mention that started it (its sender's name and the rules it also
 * matched).
 */
export class DrizzleSlackRunStartReader implements SlackRunStartReader {
  async loadByRunIds(
    runIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<Map<UuidV7, SlackRunStart>> {
    if (runIds.length === 0) {
      return new Map();
    }
    const rows: Row[] = await (dbExecutor ?? getDb())
      .select({
        runId: pipelineRuns.id,
        teamId: slackThreads.teamId,
        channelId: slackThreads.channelId,
        threadTs: slackThreads.threadTs,
        integrationId: projectIntegrations.id,
        kind: projectIntegrations.kind,
        schemaVersion: projectIntegrations.schemaVersion,
        externalScopeJson: projectIntegrations.externalScopeJson,
        senderName: sql<
          string | null
        >`${inboundEvents.payloadJson}->>'senderName'`,
        alsoMatched: sql<string[] | null>`(
          SELECT array_agg(CASE WHEN position('/' in d.rule_key) > 0 OR a.key IS NULL
            THEN d.rule_key ELSE a.key || '/' || d.rule_key END ORDER BY d.created_at, d.id)
          FROM ${inboundEventDispatches} d
          LEFT JOIN ${automations} a ON a.id = d.automation_id
          WHERE d.inbound_event_id = ${inboundEvents.id}
            AND d.reason = 'not_first_match'
        )`,
      })
      .from(pipelineRuns)
      .innerJoin(
        slackThreads,
        eq(slackThreads.id, pipelineRuns.startedBySlackThreadId),
      )
      .innerJoin(
        projectIntegrations,
        eq(projectIntegrations.id, slackThreads.slackIntegrationId),
      )
      .leftJoin(
        inboundEvents,
        and(
          eq(inboundEvents.source, "slack"),
          eq(inboundEvents.externalId, pipelineRuns.startedBySlackEventId),
        ),
      )
      .where(inArray(pipelineRuns.id, [...runIds]));
    return new Map(
      rows.map((row) => [
        parseUuidV7(row.runId),
        {
          integration: {
            id: parseUuidV7(row.integrationId),
            provider: row.kind,
            slack: {
              senderName: row.senderName,
              channelId: row.channelId,
              channelName: channelNameOf(row),
              permalink: slackThreadPermalink(row),
            },
          },
          alsoMatched: row.alsoMatched ?? [],
        },
      ]),
    );
  }
}

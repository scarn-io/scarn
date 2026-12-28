import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  inboundEvents,
  inboundEventDispatches,
} from "@scarn/core/lib/db/schema";
import type {
  InboundEventCompletion,
  InboundEventDispatch,
  InboundEventRepo,
  StoredInboundEvent,
  ProjectDeliveryScope,
} from "../application/inbound-event-repo";
import type { ProjectDeliveryQuery } from "../contracts/project-delivery-contracts";
import { readStoredInboundEventPayload } from "../contracts/inbound-event-payload-stored";

export class DrizzleInboundEventRepo implements InboundEventRepo {
  private claimable() {
    return or(
      eq(inboundEvents.status, "received"),
      and(
        eq(inboundEvents.source, "github"),
        eq(inboundEvents.status, "failed"),
        eq(inboundEvents.reason, "retryable_dispatch"),
      ),
    );
  }

  async listProjectDeliveries(
    projectId: UuidV7,
    scope: ProjectDeliveryScope,
    query: ProjectDeliveryQuery,
    db: DbExecutor = getDb(),
  ) {
    const projectDispatch = db
      .select({ id: inboundEventDispatches.id })
      .from(inboundEventDispatches)
      .where(
        and(
          eq(inboundEventDispatches.inboundEventId, inboundEvents.id),
          eq(inboundEventDispatches.projectId, projectId),
        ),
      );
    const scoped = [
      ...scope.github.flatMap(({ installationId, repoIds }) =>
        repoIds.length
          ? [
              and(
                eq(inboundEvents.source, "github"),
                eq(inboundEvents.schemaVersion, 1),
                sql`${inboundEvents.payloadJson}->>'installationId' = ${installationId}`,
                or(
                  ...repoIds.map(
                    (id) =>
                      sql`${inboundEvents.payloadJson}->'repo'->>'id' = ${String(id)}`,
                  ),
                ),
              ),
            ]
          : [],
      ),
      ...scope.slack.map(({ teamId }) =>
        and(
          eq(inboundEvents.source, "slack"),
          eq(inboundEvents.schemaVersion, 2),
          sql`${inboundEvents.payloadJson}->>'teamId' = ${teamId}`,
        ),
      ),
    ];
    const rows = await db
      .select()
      .from(inboundEvents)
      .where(
        and(
          or(exists(projectDispatch), ...scoped),
          query.source ? eq(inboundEvents.source, query.source) : undefined,
          query.event ? eq(inboundEvents.type, query.event) : undefined,
          query.status ? eq(inboundEvents.status, query.status) : undefined,
        ),
      )
      .orderBy(desc(inboundEvents.receivedAt), desc(inboundEvents.id))
      .offset(query.offset)
      .limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    const dispatches = page.length
      ? await db
          .select()
          .from(inboundEventDispatches)
          .where(
            and(
              eq(inboundEventDispatches.projectId, projectId),
              inArray(
                inboundEventDispatches.inboundEventId,
                page.map((row) => row.id),
              ),
            ),
          )
          .orderBy(
            asc(inboundEventDispatches.createdAt),
            asc(inboundEventDispatches.id),
          )
      : [];
    return {
      items: page.map((row) => {
        const read = readStoredInboundEventPayload(row.schemaVersion, row);
        return {
          id: parseUuidV7(row.id),
          source: row.source,
          event: row.type,
          action:
            read.success && read.value.source === "github"
              ? read.value.payload.action
              : null,
          status: row.status,
          reason: row.reason,
          receivedAt: row.receivedAt.toISOString(),
          processedAt: row.processedAt?.toISOString() ?? null,
          dispatches: dispatches
            .filter((dispatch) => dispatch.inboundEventId === row.id)
            .map((dispatch) => ({
              automationId: dispatch.automationId
                ? parseUuidV7(dispatch.automationId)
                : null,
              ruleKey: dispatch.ruleKey,
              outcome: dispatch.outcome,
              reason: dispatch.reason,
              taskId: dispatch.taskId ? parseUuidV7(dispatch.taskId) : null,
              runId: dispatch.pipelineRunId
                ? parseUuidV7(dispatch.pipelineRunId)
                : null,
              ...(dispatch.turnId
                ? { turnId: parseUuidV7(dispatch.turnId) }
                : {}),
            })),
        };
      }),
      nextOffset:
        rows.length > query.limit && query.offset + query.limit <= 10000
          ? query.offset + query.limit
          : null,
    };
  }

  async insertIfNew(
    event: StoredInboundEvent,
    db: DbExecutor = getDb(),
  ): Promise<boolean> {
    const rows = await db
      .insert(inboundEvents)
      .values(event)
      .onConflictDoNothing({
        target: [inboundEvents.source, inboundEvents.externalId],
      })
      .returning({ id: inboundEvents.id });
    return rows.length > 0;
  }

  async claimReceived(
    id: UuidV7,
    db: DbExecutor,
    source?: string,
  ): Promise<StoredInboundEvent | null> {
    const [row] = await db
      .select()
      .from(inboundEvents)
      .where(
        and(
          eq(inboundEvents.id, id),
          this.claimable(),
          source === undefined ? undefined : eq(inboundEvents.source, source),
        ),
      )
      .limit(1)
      .for("no key update", { skipLocked: true });
    return row ? { ...row, id: parseUuidV7(row.id) } : null;
  }

  async finish(
    id: UuidV7,
    completion: InboundEventCompletion,
    processedAt: Date,
    db: DbExecutor,
  ): Promise<void> {
    await db
      .update(inboundEvents)
      .set({
        status: completion.status,
        reason: completion.reason,
        processedAt,
        ...completion.payload,
      })
      .where(and(eq(inboundEvents.id, id), this.claimable()));
  }

  async listProjectIdsWithStartedDispatch(
    source: string,
    projectIds: UuidV7[],
    db: DbExecutor = getDb(),
  ): Promise<Set<string>> {
    if (projectIds.length === 0) return new Set();
    const rows = await db
      .selectDistinct({ projectId: inboundEventDispatches.projectId })
      .from(inboundEventDispatches)
      .innerJoin(
        inboundEvents,
        eq(inboundEvents.id, inboundEventDispatches.inboundEventId),
      )
      .where(
        and(
          eq(inboundEvents.source, source),
          eq(inboundEventDispatches.outcome, "started"),
          inArray(inboundEventDispatches.projectId, projectIds),
        ),
      );
    return new Set(
      rows.flatMap((row) => (row.projectId ? [row.projectId] : [])),
    );
  }

  async listDispatches(
    id: UuidV7,
    db: DbExecutor,
  ): Promise<InboundEventDispatch[]> {
    const rows = await db
      .select()
      .from(inboundEventDispatches)
      .where(eq(inboundEventDispatches.inboundEventId, id))
      .orderBy(
        asc(inboundEventDispatches.createdAt),
        asc(inboundEventDispatches.id),
      );
    return rows.flatMap((row) =>
      row.projectId === null
        ? []
        : [
            {
              projectId: parseUuidV7(row.projectId),
              automationId: row.automationId
                ? parseUuidV7(row.automationId)
                : null,
              ruleKey: row.ruleKey,
              outcome: row.outcome,
              reason: row.reason,
              taskId: row.taskId ? parseUuidV7(row.taskId) : null,
              pipelineRunId: row.pipelineRunId
                ? parseUuidV7(row.pipelineRunId)
                : null,
              turnId: row.turnId ? parseUuidV7(row.turnId) : null,
            },
          ],
    );
  }

  async appendDispatch(
    id: UuidV7,
    dispatch: InboundEventDispatch,
    createdAt: Date,
    db: DbExecutor,
  ): Promise<void> {
    await db.insert(inboundEventDispatches).values({
      ...dispatch,
      id: createUuidV7(),
      inboundEventId: id,
      createdAt,
    });
  }

  async replaceFailedDispatch(
    id: UuidV7,
    dispatch: InboundEventDispatch,
    db: DbExecutor,
  ): Promise<void> {
    await db
      .update(inboundEventDispatches)
      .set(dispatch)
      .where(
        and(
          eq(inboundEventDispatches.inboundEventId, id),
          eq(inboundEventDispatches.projectId, dispatch.projectId),
          dispatch.automationId === null
            ? isNull(inboundEventDispatches.automationId)
            : eq(inboundEventDispatches.automationId, dispatch.automationId),
          dispatch.ruleKey === null
            ? isNull(inboundEventDispatches.ruleKey)
            : eq(inboundEventDispatches.ruleKey, dispatch.ruleKey),
          eq(inboundEventDispatches.outcome, "failed"),
          eq(inboundEventDispatches.reason, "retryable_dispatch"),
        ),
      );
  }

  async listStaleReceivedIds(
    before: Date,
    limit: number,
    db: DbExecutor = getDb(),
    source?: string,
  ): Promise<UuidV7[]> {
    if (limit <= 0) return [];
    const rows = await db
      .select({ id: inboundEvents.id })
      .from(inboundEvents)
      .where(
        and(
          this.claimable(),
          lt(inboundEvents.receivedAt, before),
          source === undefined ? undefined : eq(inboundEvents.source, source),
        ),
      )
      .orderBy(asc(inboundEvents.receivedAt), asc(inboundEvents.id))
      .limit(limit);
    return rows.map((row) => parseUuidV7(row.id));
  }

  async deleteReceivedBefore(
    before: Date,
    limit: number,
    db: DbExecutor = getDb(),
    source?: string,
  ): Promise<number> {
    if (limit <= 0) return 0;
    const batch = db
      .select({ id: inboundEvents.id })
      .from(inboundEvents)
      .where(
        and(
          lt(inboundEvents.receivedAt, before),
          source === undefined ? undefined : eq(inboundEvents.source, source),
        ),
      )
      .orderBy(asc(inboundEvents.receivedAt), asc(inboundEvents.id))
      .limit(limit)
      .for("update", { skipLocked: true });
    const rows = await db
      .delete(inboundEvents)
      .where(inArray(inboundEvents.id, batch))
      .returning({ id: inboundEvents.id });
    return rows.length;
  }
}

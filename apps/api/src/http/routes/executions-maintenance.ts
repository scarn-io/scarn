import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { purgeAbandonedTaskLogs } from "@scarn/core/tasks/task-log/application/purge-abandoned-task-logs";
import { sweepDeletedStorage } from "@scarn/core/tasks/storage-sweep/application/sweep-deleted-storage";
import { sweepStaleArtifactBundles } from "@scarn/core/tasks/storage-sweep/application/sweep-stale-artifact-bundles";
import { pruneScheduledTasks } from "@scarn/core/tasks/scheduled-task-retention/application/prune-scheduled-tasks";
import { prunePipelineRuns } from "@scarn/core/pipeline-executions/pipeline-run-retention/application/prune-pipeline-runs";
import { pruneSlackInstallStateNonces } from "@scarn/core/integrations/slack-events/application/prune-slack-events";
import { pruneInboundEvents } from "@scarn/core/integrations/inbound-events/application/prune-inbound-events";
import { pruneExpiredStoreEntries } from "@scarn/core/store/store-entry/application/prune-expired-store-entries";
import { pruneAbandonedFileUploads } from "@scarn/core/files/project-file/application/prune-abandoned-file-uploads";
import { pruneSecretDeliveries } from "@scarn/core/secrets/secret-delivery/application/prune-secret-deliveries";
import { createServiceAuthenticated } from "./service-authenticated";
import { stdErrors } from "./task-run-route-helpers";
import { responseSchemas } from "../response-schemas";

const purgeAbandonedLogsResultSchema = z.object({
  stepsPurged: z.number().int().nonnegative(),
  linesPurged: z.number().int().nonnegative(),
});

const sweepDeletedStorageResultSchema = z.object({
  swept: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  overdue: z.number().int().nonnegative(),
  staleBundlesFailed: z.number().int().nonnegative(),
  staleBundleMembersDeleted: z.number().int().nonnegative(),
});

const pruneScheduledTasksResultSchema = z.object({
  deleted: z.number().int().nonnegative(),
  batches: z.number().int().nonnegative(),
  outbox: z.object({
    sent: z.number().int().nonnegative(),
    cancelled: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    batches: z.number().int().nonnegative(),
  }),
  slack: z.object({
    events: z.number().int().nonnegative(),
    nonces: z.number().int().nonnegative(),
    batches: z.number().int().nonnegative(),
  }),
  pipelineRuns: z.object({
    deleted: z.number().int().nonnegative(),
    batches: z.number().int().nonnegative(),
  }),
  storeEntries: z.object({
    bytesFreed: z.number().int().nonnegative(),
    batches: z.number().int().nonnegative(),
  }),
  fileUploads: z.object({
    deleted: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
  }),
  secretDeliveries: z.object({
    deleted: z.number().int().nonnegative(),
  }),
});

const settledValue = <T>(settled: PromiseSettledResult<T>): T => {
  if (settled.status === "rejected") throw settled.reason;
  return settled.value;
};

const pruneInboxAndSlackNonces = async (appContext: AppContext) => {
  const [events, nonces] = await Promise.allSettled([
    pruneInboundEvents({
      inboundEventRepo: appContext.inboundEventRepo,
      timeProvider: appContext.timeProvider,
    }),
    pruneSlackInstallStateNonces({
      slackInstallStateNonces: appContext.slackInstallStateNonces,
      timeProvider: appContext.timeProvider,
    }),
  ]);
  if (events.status === "rejected" && nonces.status === "rejected") {
    appContext.logger.error(
      { err: nonces.reason },
      "Slack nonces prune failed",
    );
  }
  const eventResult = settledValue(events);
  const nonceResult = settledValue(nonces);
  return {
    events: eventResult.events,
    nonces: nonceResult.nonces,
    batches: eventResult.batches + nonceResult.batches,
  };
};

const pruneScheduledTasksAndOutbox = async (appContext: AppContext) => {
  const [
    tasks,
    outbox,
    slack,
    pipelineRuns,
    storeEntries,
    fileUploads,
    secretDeliveries,
  ] = await Promise.allSettled([
      pruneScheduledTasks({
        taskRepo: appContext.taskRepo,
        taskRunRepo: appContext.taskRunRepo,
        userNotificationRepo: appContext.userNotificationRepo,
        storageSweepRepo: appContext.storageSweepRepo,
        objectStore: appContext.objectStore,
        orgRepo: appContext.orgRepo,
        domainEventDispatcher: appContext.domainEventDispatcher,
        timeProvider: appContext.timeProvider,
        logger: appContext.logger,
      }),
      appContext.outbox.prune(),
      pruneInboxAndSlackNonces(appContext),
      prunePipelineRuns({
        pipelineRunRepo: appContext.pipelineRunRepo,
        taskRunRepo: appContext.taskRunRepo,
        userNotificationRepo: appContext.userNotificationRepo,
        conversationRepo: appContext.conversationRepo,
        slackThreadRepo: appContext.slackThreadRepo,
        storageSweepRepo: appContext.storageSweepRepo,
        objectStore: appContext.objectStore,
        orgRepo: appContext.orgRepo,
        domainEventDispatcher: appContext.domainEventDispatcher,
        timeProvider: appContext.timeProvider,
        logger: appContext.logger,
      }),
      pruneExpiredStoreEntries({
        storeEntryRepo: appContext.storeEntryRepo,
        usageMeterRepo: appContext.usageMeterRepo,
        timeProvider: appContext.timeProvider,
      }),
      pruneAbandonedFileUploads({
        projectFileUploadRepo: appContext.projectFileUploadRepo,
        objectStore: appContext.objectStore,
        timeProvider: appContext.timeProvider,
        logger: appContext.logger,
      }),
      pruneSecretDeliveries({
        secretDeliveryRepo: appContext.secretDeliveryRepo,
        timeProvider: appContext.timeProvider,
      }),
    ]);
  const settled: { name: string; result: PromiseSettledResult<unknown> }[] = [
    { name: "Scheduled-Task", result: tasks },
    { name: "Outbox", result: outbox },
    { name: "Slack events", result: slack },
    { name: "Pipeline run", result: pipelineRuns },
    { name: "Store entries", result: storeEntries },
    { name: "File uploads", result: fileUploads },
    { name: "Secret deliveries", result: secretDeliveries },
  ];
  const failures = settled.flatMap(({ name, result }) =>
    result.status === "rejected"
      ? [{ name, reason: result.reason as unknown }]
      : [],
  );
  for (const other of failures.slice(1)) {
    appContext.logger.error(
      { err: other.reason },
      `${other.name} prune failed`,
    );
  }
  return {
    ...settledValue(tasks),
    outbox: settledValue(outbox),
    slack: settledValue(slack),
    pipelineRuns: settledValue(pipelineRuns),
    storeEntries: settledValue(storeEntries),
    fileUploads: settledValue(fileUploads),
    secretDeliveries: settledValue(secretDeliveries),
  };
};

// Machine-to-machine maintenance trigger that cleans up the live log feed for
// tasks that reached the terminal `abandoned` status. Abandoned tasks
// never run the completion path, so their hot `task_log_lines` rows
// are otherwise orphaned forever. Abandoned logs are intentionally NOT archived
// to object storage — they are simply dropped from Postgres. Invoked on a
// schedule by AWS EventBridge (see infra/purge-abandoned-logs-schedule.tf),
// authenticated with a shared bearer token via `createServiceAuthenticated`
// (NOT a user session). The use case is idempotent, so a missed or duplicate
// invocation is harmless.
//
// `sweep-deleted-storage` is the delayed second pass of the deletion contract
// (docs/adr/0003-conversation-deletion-contract.md): it deletes the stored
// objects of deleted runs once their pre-issued upload URLs have expired. It
// also fails artifact bundles left `pending` for over a day and deletes the
// members they did upload.
// Scheduled by infra/sweep-deleted-storage-schedule.tf.
//
// `prune-scheduled-tasks` deletes the old, ended Tasks schedules started,
// keeping what `scheduled-task-retention.ts` says to keep, through the same
// deletion contract. Scheduled by infra/prune-scheduled-tasks-schedule.tf,
// before the storage sweep. The same daily call prunes finished outbox
// messages past their retention (`outbox-retention.ts`), and all inbound
// events past 30 days (`prune-inbound-events.ts`), independently of expired
// Slack install-state nonces, and pipeline runs that ended over 30 days ago
// with their step Tasks (`prune-pipeline-runs.ts`), and expired project store
// entries (`prune-expired-store-entries.ts`), and file uploads never recorded
// (`prune-abandoned-file-uploads.ts`), and secret delivery records older than
// 90 days (`prune-secret-deliveries.ts`). The prunes run independently: all always run,
// and if any fails the call fails (with the others' failures logged) so the
// scheduler sees it and retries; all are idempotent.
export const createExecutionsMaintenanceRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createServiceAuthenticated())
    .post(
      "/internal/executions/purge-abandoned-logs",
      {
        response: responseSchemas({
          200: purgeAbandonedLogsResultSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "purgeAbandonedTaskLogs",
          tags: ["TaskRuns"],
        },
      },
      async () =>
        await purgeAbandonedTaskLogs({
          logFeedStore: appContext.logFeedStore,
          timeProvider: appContext.timeProvider,
          logger: appContext.logger,
        }),
    )
    .post(
      "/internal/executions/sweep-deleted-storage",
      {
        response: responseSchemas({
          200: sweepDeletedStorageResultSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "sweepDeletedStorage",
          tags: ["TaskRuns"],
        },
      },
      async () => {
        const swept = await sweepDeletedStorage({
          storageSweepRepo: appContext.storageSweepRepo,
          objectStore: appContext.objectStore,
          timeProvider: appContext.timeProvider,
          logger: appContext.logger,
        });
        const staleBundles = await sweepStaleArtifactBundles({
          artifactBundleRepo: appContext.artifactBundleRepo,
          artifactRepo: appContext.artifactRepo,
          objectStore: appContext.objectStore,
          orgRepo: appContext.orgRepo,
          domainEventDispatcher: appContext.domainEventDispatcher,
          timeProvider: appContext.timeProvider,
          logger: appContext.logger,
        });
        return {
          ...swept,
          staleBundlesFailed: staleBundles.failed,
          staleBundleMembersDeleted: staleBundles.membersDeleted,
        };
      },
    )
    .post(
      "/internal/executions/prune-scheduled-tasks",
      {
        response: responseSchemas({
          200: pruneScheduledTasksResultSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "pruneScheduledTasks",
          tags: ["TaskRuns"],
        },
      },
      async () => await pruneScheduledTasksAndOutbox(appContext),
    );

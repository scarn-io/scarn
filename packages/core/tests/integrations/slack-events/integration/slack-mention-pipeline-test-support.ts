import type { AutomationDocument } from "@scarn/shared-core/automations";
import { afterEach } from "bun:test";
import { asc, eq } from "drizzle-orm";
import type { PipelineDocument } from "@scarn/shared-core/pipelines";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { SlackProjectIntegration } from "@/integrations/project-integration/domain/project-integration-entity";
import { getDb } from "@/lib/db";
import {
  inboundEventDispatches,
  pipelineRuns,
  projectIntegrations,
  tasks,
} from "@/lib/db/schema";
import { createPipelineFromDocument } from "tests/pipeline-definitions/pipeline-test-support";
import {
  projectAutomation,
  uniqueKey,
} from "tests/pipeline-definitions/automation/integration/automation-runner-test-support";
import { unwrapAsync } from "tests/utils";
import type { SlackEventsHarness } from "./slack-events-test-support";
import {
  CHANNEL,
  setUpSlackMentionProject,
} from "./slack-mention-test-support";

let harness: SlackEventsHarness | null = null;

/** Registers the cleanup of the project's harness after each test of the file. */
export const stopHarnessAfterEach = () => {
  afterEach(async () => {
    await harness?.stop();
    harness = null;
  });
};

/**
 * A project linked to the harness's Slack workspace, with a single-step
 * pipeline that takes the mention's text and thread key, and helpers to
 * publish and enable `integrations.slack.mention` automations over it, post
 * mentions and read what they dispatched and started.
 */
export const setUpMentionPipelineProject = async (
  options: Parameters<typeof setUpSlackMentionProject>[0] = {},
) => {
  const project = await setUpSlackMentionProject(options);
  harness = project.h;
  const { h, apiClient, headers, projectId, integrationId } = project;

  const stepKey = `answer_${crypto.randomUUID().slice(0, 8)}`;
  await unwrapAsync(
    apiClient.api["step-definitions"].post(
      {
        projectId,
        key: stepKey,
        name: stepKey,
        description: "Answers a Slack mention",
        prompt: "Answer the mention.",
        version: 1,
        kind: "user_defined",
        inputSchemaJson: { type: "object" },
        resultSchemaJson: { type: "object" },
        status: "active",
        repo: { mode: "readOnly" },
        grants: [],
      },
      { headers },
    ),
  );

  const mentionInput: PipelineDocument["inputSchema"] = {
    type: "object",
    properties: { text: { type: "string" }, threadKey: { type: "string" } },
    required: ["text", "threadKey"],
    additionalProperties: false,
  };

  /**
   * A pipeline whose step routes to `done` with `reply` as its output's
   * `reply`; a null `reply` leaves it out of the output (a `note` instead),
   * as a pipeline changed after publish might.
   */
  const createPipeline = async (
    inputSchema?: PipelineDocument["inputSchema"],
    reply: string | null = "Done.",
  ) => {
    const document: PipelineDocument = {
      schemaVersion: 1,
      key: uniqueKey("answer"),
      ...(inputSchema === undefined ? {} : { inputSchema }),
      outputSchema: {
        type: "object",
        properties: { reply: { type: "string" }, note: { type: "string" } },
        required: [reply === null ? "note" : "reply"],
      },
      start: { to: "answer" },
      nodes: {
        answer: {
          kind: "step",
          step: stepKey,
          next: {
            routes: [
              {
                to: "done",
                args:
                  reply === null
                    ? { note: { value: "No reply." } }
                    : { reply: { value: reply } },
              },
            ],
          },
        },
        done: { kind: "succeed" },
      },
    };
    return await createPipelineFromDocument(
      apiClient,
      headers,
      projectId,
      document,
    );
  };

  const pipeline = await createPipeline(mentionInput);

  const pipelineRoute = (to: string = pipeline.key, extra: object = {}) => ({
    kind: "pipeline",
    to,
    args: { text: "event.slack.text", threadKey: "event.slack.threadTs" },
    ...extra,
  });

  const stepRoute = (extra: object = {}) => ({
    kind: "step",
    to: stepKey,
    args: { text: "event.slack.text" },
    ...extra,
  });

  /**
   * Publishes a project automation with one `integrations.slack.mention`
   * rule over `next` (and `rule`'s `concurrency` or `conversation`);
   * enabled unless told otherwise.
   */
  const publishMentionAutomation = async (
    key: string,
    next: object = { routes: [pipelineRoute()] },
    options: { enabled?: boolean; rule?: object } = {},
  ) => {
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .automations({ key })
        .put(
          {
            document: projectAutomation(key, [
              {
                key: "answer",
                event: "integrations.slack.mention",
                ...options.rule,
                next,
              },
            ]) as unknown as AutomationDocument,
          },
          { headers },
        ),
    );
    if (options.enabled !== false) {
      await unwrapAsync(
        apiClient.api
          .projects({ projectId })
          .automations({ key })
          .enable.post(undefined, { headers }),
      );
    }
  };

  /** Posts a mention and waits for it to be processed; returns its inbound event row. */
  const postMention = async (overrides: Record<string, unknown> = {}) => {
    const event = h.mention(overrides);
    const { eventId } = await h.postEvent({ teamId: h.slack.teamId, event });
    await h.settle();
    const [row] = await h.rows(eventId);
    if (!row) {
      throw new Error(`No inbound event ${eventId}`);
    }
    return { event, row };
  };

  const runsOfProject = () =>
    getDb()
      .select()
      .from(pipelineRuns)
      .where(eq(pipelineRuns.projectId, projectId));

  const runOf = async (pipelineExecutionId: UuidV7) =>
    await unwrapAsync(
      apiClient.api["pipeline-executions"]({ pipelineExecutionId }).get({
        headers,
      }),
    );

  const tasksOfProject = () =>
    getDb().select().from(tasks).where(eq(tasks.projectId, projectId));

  /** The mention's recorded rule dispatches, oldest first. */
  const dispatchesOf = (row: { id: string }) =>
    getDb()
      .select()
      .from(inboundEventDispatches)
      .where(eq(inboundEventDispatches.inboundEventId, row.id))
      .orderBy(asc(inboundEventDispatches.createdAt));

  const integrationRow = async () => {
    const [row] = await getDb()
      .select()
      .from(projectIntegrations)
      .where(eq(projectIntegrations.id, integrationId));
    return row;
  };

  /** Claims the project's only queued step Task and completes it. */
  const completeStep = async (
    status: "succeeded" | "failed",
    errorJson: Record<string, unknown> | null = null,
  ) => {
    const [claimed] = await project.claims();
    if (!claimed) {
      throw new Error("Expected a claim");
    }
    await unwrapAsync(
      apiClient.api["task-runs"]({
        taskRunId: claimed.task.id,
      }).completions.post(
        { claimToken: claimed.claimToken, status, resultJson: {}, errorJson },
        { headers },
      ),
    );
  };

  /** Claims and succeeds the project's only queued step Task, ending its run. */
  const succeedRun = () => completeStep("succeeded");

  /** Cancels the run as the project's owner. */
  const cancelRun = async (pipelineExecutionId: UuidV7) =>
    await unwrapAsync(
      apiClient.api["pipeline-executions"]({ pipelineExecutionId }).cancel.put(
        undefined,
        { headers },
      ),
    );

  /** Reruns the run's step visit, reopening the run. */
  const rerunStep = async (pipelineExecutionId: UuidV7) => {
    const run = await runOf(pipelineExecutionId);
    const visit = run.visits
      .filter(
        (each) => each.nodeId === "answer" && each.status !== "superseded",
      )
      .at(-1);
    if (!visit) {
      throw new Error("Expected a visit to answer");
    }
    await unwrapAsync(
      apiClient.api["pipeline-executions"]({ pipelineExecutionId })
        .visits({ visitId: visit.id })
        .rerun.post(undefined, { headers }),
    );
  };

  /**
   * Another project of the same owner linked to the same workspace, with an enabled automation whose mention rule starts a step
   * there. Returns the project's id.
   */
  const linkAnotherProject = async () => {
    const other = parseUuidV7(
      (
        await unwrapAsync(
          apiClient.api.projects.post(
            {
              name: "Other Slack Mention Project",
              description: "Another project on the workspace",
              gitUrl: "https://github.com/example/other-project.git",
            },
            { headers },
          ),
        )
      ).id,
    );
    await h.appContext.projectIntegrationRepo.create(
      SlackProjectIntegration.create({
        projectId: other,
        installationRef: project.installationId,
        scope: { teamId: h.slack.teamId },
      }),
    );
    const otherStep = uniqueKey("other_answer").replaceAll("-", "_");
    await unwrapAsync(
      apiClient.api["step-definitions"].post(
        {
          projectId: other,
          key: otherStep,
          name: otherStep,
          description: "Answers a Slack mention",
          prompt: "Answer the mention.",
          version: 1,
          kind: "user_defined",
          inputSchemaJson: { type: "object" },
          resultSchemaJson: { type: "object" },
          status: "active",
          repo: { mode: "readOnly" },
          grants: [],
        },
        { headers },
      ),
    );
    const key = uniqueKey("mentions");
    await unwrapAsync(
      apiClient.api
        .projects({ projectId: other })
        .automations({ key })
        .put(
          {
            document: projectAutomation(key, [
              {
                key: "answer",
                event: "integrations.slack.mention",
                next: { routes: [{ kind: "step", to: otherStep }] },
              },
            ]) as unknown as AutomationDocument,
          },
          { headers },
        ),
    );
    await unwrapAsync(
      apiClient.api
        .projects({ projectId: other })
        .automations({ key })
        .enable.post(undefined, { headers }),
    );
    return other;
  };

  return {
    ...project,
    linkAnotherProject,
    pipeline,
    mentionInput,
    createPipeline,
    stepKey,
    pipelineRoute,
    stepRoute,
    publishMentionAutomation,
    postMention,
    runsOfProject,
    tasksOfProject,
    dispatchesOf,
    runOf,
    integrationRow,
    completeStep,
    succeedRun,
    cancelRun,
    rerunStep,
    orderingKey: (threadTs: string) =>
      `slack:${h.slack.teamId}:${CHANNEL}:${threadTs}`,
  };
};

export type MentionPipelineProject = Awaited<
  ReturnType<typeof setUpMentionPipelineProject>
>;

export const runIdOf = (row: { pipelineRunId: string | null }): UuidV7 => {
  if (row.pipelineRunId === null) {
    throw new Error("Expected the mention to have a run");
  }
  return parseUuidV7(row.pipelineRunId);
};

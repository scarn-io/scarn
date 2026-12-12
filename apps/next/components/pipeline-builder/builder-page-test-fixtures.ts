/**
 * The builder page's fake API responses: ids, the bodies of drafting,
 * Save and a draft read, and API problems. `builder-page-test-support`
 * serves them.
 */
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import type { BuilderStepDefinitionContract } from "@scarn/core/pipeline-definitions/builder/contracts/builder-bundle-contracts";

export const PROJECT_ID = "01890a5d-ac96-774b-bcce-b302099a8057";
export const SESSION_ID = "01890a5d-ac96-774b-bcce-b302099a805c";
export const PIPELINE_DEFINITION_ID = "01890a5d-ac96-774b-bcce-b302099a8058";
const PIPELINE_VERSION_ID = "01890a5d-ac96-774b-bcce-b302099a8059";
const AUTOMATION_ID = "01890a5d-ac96-774b-bcce-b302099a805a";
const AUTOMATION_VERSION_ID = "01890a5d-ac96-774b-bcce-b302099a805b";
const SETUP_ID = "01890a5d-ac96-774b-bcce-b302099a805d";

export type Response = { data: unknown; error: { value: unknown } | null };

export type Latest = {
  steps: BuilderStepDefinitionContract[];
  pipeline: AnyJsonObject | null;
  automation: AnyJsonObject | null;
};

/** A draft of the session's history. */
export type FakeDraft = {
  number: number;
  savedByTaskRunId: string | null;
  createdAt: string;
  latest: Latest;
};

/** A draft with what the latest also says: saved, and where it was drafted. */
export type FakeDraftRead = FakeDraft & {
  saved: boolean;
  machineName: string | null;
  provider: string | null;
};

/** The id of the designer's `index`th task run. */
export const runId = (index: number) =>
  `01890a5d-ac96-774b-bcce-b302099a83${String(index).padStart(2, "0")}`;

export const messageId = (index: number) =>
  `01890a5d-ac96-774b-bcce-b302099a82${String(index).padStart(2, "0")}`;

const stepId = (index: number) =>
  `01890a5d-ac96-774b-bcce-b302099a81${String(index).padStart(2, "0")}`;

export const ok = (data: object | null): Response => ({ data, error: null });

export const drafted = (pipelineKey: string): Response =>
  ok({
    steps: [],
    pipeline: {
      id: PIPELINE_DEFINITION_ID,
      key: pipelineKey,
      versionId: PIPELINE_VERSION_ID,
      version: 1,
      status: "draft",
      base: null,
      saved: true,
    },
    automation: {
      id: AUTOMATION_ID,
      key: "bug-repro",
      versionId: AUTOMATION_VERSION_ID,
      version: 1,
      status: "draft",
      base: null,
      saved: true,
    },
    warnings: [],
  });

export const sessionSaved = (pipelineKey: string): Response =>
  ok({
    steps: [],
    pipeline: {
      id: PIPELINE_DEFINITION_ID,
      key: pipelineKey,
      versionId: PIPELINE_VERSION_ID,
      version: 1,
      activated: true,
    },
    automation: {
      id: AUTOMATION_ID,
      key: "bug-repro",
      versionId: AUTOMATION_VERSION_ID,
      version: 1,
      activated: true,
      enabled: true,
    },
    setup: {
      id: SETUP_ID,
      projectId: PROJECT_ID,
      key: pipelineKey,
      conversationId: SESSION_ID,
      state: "active",
      createdByUserId: null,
      archivedAt: null,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
      keys: [],
      upgradeAvailable: false,
      kind: "custom",
      entryRef: null,
      resolvedVersion: null,
    },
  });

export const problem = (
  status: number,
  code: string,
  detail: string,
  meta?: Record<string, unknown>,
): Response => ({
  data: null,
  error: { value: { status, code, detail, meta } },
});

/** One draft as `GET …/drafts/:number` returns it: every step a draft of the session. */
export const draftBody = (draft: FakeDraftRead) => {
  const latest = draft.latest;
  const version = (doc: AnyJsonObject, id: string, versionId: string) => ({
    id,
    key: typeof doc["key"] === "string" ? doc["key"] : "",
    versionId,
    version: 1,
    status: "draft",
  });
  return {
    number: draft.number,
    savedByTaskRunId: draft.savedByTaskRunId,
    createdAt: draft.createdAt,
    saved: draft.saved,
    machineName: draft.machineName,
    provider: draft.provider,
    libraryPick: null,
    bundle: {
      steps: latest.steps.map((step) => ({ ...step, base: null })),
      pipeline: latest.pipeline
        ? { base: null, document: latest.pipeline }
        : null,
      automation: latest.automation
        ? { base: null, document: latest.automation }
        : null,
    },
    versions: {
      steps: latest.steps.map((step, index) => ({
        key: step.key,
        id: stepId(index),
        version: 1,
        status: "draft",
      })),
      pipeline: latest.pipeline
        ? version(latest.pipeline, PIPELINE_DEFINITION_ID, PIPELINE_VERSION_ID)
        : null,
      automation: latest.automation
        ? version(latest.automation, AUTOMATION_ID, AUTOMATION_VERSION_ID)
        : null,
    },
  };
};

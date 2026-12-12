/**
 * Saving a builder session as a custom setup (setups-and-library decisions
 * 25 and 34), and builder drafts on keys a setup owns (decision 19), all
 * through `POST …/builder/sessions/:sessionId/save`.
 */
import { describe, expect } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { automations, pipelineGraphs, stepDefinitions } from "@/lib/db/schema";
import type { AnyJsonObject } from "@/common/contracts/json";
import type { BuilderStepDefinitionContract } from "@/pipeline-definitions/builder/contracts/builder-bundle-contracts";
import { serialTest, unwrapAsync } from "tests/utils";
import { createRepoConversationHarness } from "tests/conversations/conversation/repo-conversation-test-support";
import { startOnLabel } from "../../automation/integration/automation-test-support";
import {
  buildAgentStepDefinitionPayload,
  singleStepPipelineDocument,
} from "../../pipeline-test-support";
import { installRowCounts } from "./install-library-setup-support";

type Base = number | null;
type BundleStep = BuilderStepDefinitionContract & { base: Base };
type Bundle = {
  steps: BundleStep[];
  pipeline?: { base: Base; document: AnyJsonObject } | null;
  automation?: { base: Base; document: AnyJsonObject } | null;
};

const agentStep = (
  key: string,
  base: Base = null,
  prompt = "Return a result payload.",
): BundleStep => ({
  key,
  name: "Builder step",
  description: "Step saved by a builder bundle",
  prompt,
  version: 1,
  kind: "user_defined",
  inputSchemaJson: { type: "object" },
  resultSchemaJson: { type: "object" },
  errors: [],
  retry: [],
  grants: [],
  maxTurns: null,
  grantRequests: false,
  status: "active",
  base,
});

const shortKey = (name: string) => `${name}-${crypto.randomUUID().slice(0, 8)}`;

const newBundle = () => {
  const stepKey = shortKey("step");
  const pipelineKey = shortKey("pipeline");
  return {
    stepKey,
    pipelineKey,
    bundle: {
      steps: [agentStep(stepKey)],
      pipeline: {
        base: null,
        document: singleStepPipelineDocument(
          pipelineKey,
          stepKey,
        ) as unknown as AnyJsonObject,
      },
      automation: {
        base: null,
        document: startOnLabel(
          pipelineKey,
          "bug",
          pipelineKey,
        ) as unknown as AnyJsonObject,
      },
    } satisfies Bundle,
  };
};

const errorOf = (error: { value: unknown } | null | undefined) =>
  error?.value as
    | { code?: string; meta?: Record<string, unknown>; status?: number }
    | undefined;

describe("custom setups", () => {
  const { h, headersFor } = createRepoConversationHarness();
  const projectId = () => h.requireSetup().projectId;
  const ownerId = () => h.requireSetup().ownerId;
  const project = () => h.apiClient.api.projects({ projectId: projectId() });

  const openSession = async (): Promise<UuidV7> =>
    parseUuidV7(
      (
        await unwrapAsync(
          project().builder.conversations.post(
            { body: "Design me a pipeline." },
            headersFor(),
          ),
        )
      ).id,
    );

  const session = (sessionId: UuidV7) =>
    project().builder.sessions({ sessionId });
  const draft = (sessionId: UuidV7, bundle: Bundle) =>
    session(sessionId).drafts.post(bundle, headersFor());
  const save = (sessionId: UuidV7, body: { baseKey?: string } = {}) =>
    session(sessionId).save.post(body, headersFor());

  const automationRow = async (key: string) =>
    (
      await getDb()
        .select()
        .from(automations)
        .where(eq(automations.projectId, projectId()))
    ).find((row) => row.key === key);

  serialTest(
    "the first save creates the setup and turns it on; a later save updates it and keeps the automation off",
    async () => {
      const sessionId = await openSession();
      const { bundle, stepKey, pipelineKey } = newBundle();
      await unwrapAsync(draft(sessionId, bundle));

      const first = await unwrapAsync(save(sessionId));
      expect(first.setup).toMatchObject({
        kind: "custom",
        key: pipelineKey,
        conversationId: sessionId,
        entryRef: null,
        createdByUserId: ownerId(),
        state: "active",
      });
      expect(
        first.setup.keys.map((key) => `${key.definitionKind}:${key.key}`).sort(),
      ).toEqual(
        [
          `automation:${pipelineKey}`,
          `pipeline:${pipelineKey}`,
          `step:${stepKey}`,
        ].sort(),
      );
      expect(first.automation).toMatchObject({ activated: true, enabled: true });
      const setupId = first.setup.id;
      const [step] = await getDb()
        .select()
        .from(stepDefinitions)
        .where(eq(stepDefinitions.id, parseUuidV7(first.steps[0]?.id ?? "")));
      expect(step).toMatchObject({ setupId, status: "active", origin: "builder" });
      const [pipeline] = await getDb()
        .select()
        .from(pipelineGraphs)
        .where(eq(pipelineGraphs.id, parseUuidV7(first.pipeline?.id ?? "")));
      expect(pipeline?.setupId).toBe(setupId);
      expect(await automationRow(pipelineKey)).toMatchObject({
        setupId,
        enabled: true,
        enabledByUserId: ownerId(),
      });

      await unwrapAsync(
        project().automations({ key: pipelineKey }).disable.post(
          undefined,
          headersFor(),
        ),
      );
      const secondStepKey = shortKey("step");
      await unwrapAsync(
        draft(sessionId, {
          steps: [
            agentStep(stepKey, 1, "Return a better result."),
            agentStep(secondStepKey),
          ],
          pipeline: { ...bundle.pipeline, base: 1 },
          automation: {
            base: 1,
            document: {
              ...bundle.automation.document,
              title: "Start on bugs, renamed",
            },
          },
        }),
      );

      const second = await unwrapAsync(save(sessionId));
      expect(second.setup.id).toBe(setupId);
      expect(Date.parse(second.setup.updatedAt)).toBeGreaterThanOrEqual(
        Date.parse(first.setup.updatedAt),
      );
      expect(second.setup.keys.map((key) => key.key)).toContain(secondStepKey);
      expect(second.automation).toMatchObject({
        activated: true,
        enabled: false,
      });
      expect(await automationRow(pipelineKey)).toMatchObject({
        setupId,
        enabled: false,
      });
      const steps = await getDb()
        .select()
        .from(stepDefinitions)
        .where(inArray(stepDefinitions.key, [stepKey, secondStepKey]));
      const active = steps.filter((each) => each.status === "active");
      expect(active.find((each) => each.key === stepKey)?.setupId).toBe(setupId);
      expect(active.find((each) => each.key === secondStepKey)?.setupId).toBe(
        setupId,
      );
    },
  );

  serialTest(
    "a key git owns clashes: 409 naming git, and nothing is written",
    async () => {
      const { bundle, stepKey } = newBundle();
      await unwrapAsync(
        h.apiClient.api["step-definitions"].put(
          buildAgentStepDefinitionPayload(projectId(), stepKey),
          headersFor(),
        ),
      );
      const sessionId = await openSession();
      await unwrapAsync(
        draft(sessionId, {
          ...bundle,
          steps: [agentStep(stepKey, 1, "Edited by the builder.")],
        }),
      );
      const before = await installRowCounts(projectId());

      const { error } = await save(sessionId);
      expect(errorOf(error)).toMatchObject({
        status: 409,
        code: "SETUP_KEY_TAKEN",
        meta: {
          clashes: [
            { definitionKind: "step", key: stepKey, owner: { kind: "git" } },
          ],
        },
      });
      expect(await installRowCounts(projectId())).toEqual(before);
      const live = await unwrapAsync(
        h.apiClient.api["step-definitions"].get({
          query: { projectId: projectId() },
          ...headersFor(),
        }),
      );
      expect(live.find((each) => each.key === stepKey)?.version).toBe(1);
    },
  );

  serialTest(
    "a draft on a setup-owned key saves and changes nothing live; Save refuses it naming the setup",
    async () => {
      const baseKey = shortKey("bug-repro");
      const installed = await unwrapAsync(
        project().setups.post(
          { entryRef: "scarn/bug-repro", options: {}, baseKey },
          headersFor(),
        ),
      );
      const owned = installed.steps[0];
      if (!owned) throw new Error("bug-repro installed no steps");
      const sessionId = await openSession();

      const drafted = await unwrapAsync(
        draft(sessionId, {
          steps: [agentStep(owned.key, owned.version, "Edited in the builder.")],
        }),
      );
      expect(drafted.steps).toMatchObject([
        { key: owned.key, status: "draft", saved: true },
      ]);
      const [liveStep] = await getDb()
        .select()
        .from(stepDefinitions)
        .where(eq(stepDefinitions.id, parseUuidV7(owned.id)));
      expect(liveStep).toMatchObject({
        status: "active",
        version: owned.version,
        setupId: installed.setup.id,
      });

      const saved = await save(sessionId, { baseKey: shortKey("edited") });
      expect(errorOf(saved.error)).toMatchObject({
        status: 409,
        code: "SETUP_KEY_TAKEN",
        meta: {
          clashes: [
            {
              definitionKind: "step",
              key: owned.key,
              owner: { kind: "setup", key: baseKey },
            },
          ],
        },
      });
      const versions = await getDb()
        .select()
        .from(stepDefinitions)
        .where(eq(stepDefinitions.key, owned.key));
      expect(
        versions
          .filter(
            (each) => each.projectId === projectId() && each.status === "active",
          )
          .map((each) => each.id),
      ).toEqual([owned.id]);
    },
  );
});

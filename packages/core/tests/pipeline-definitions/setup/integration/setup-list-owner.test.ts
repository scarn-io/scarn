/**
 * The pipeline and automation lists carry the setup that owns each item
 * (setups-and-library decision 29): `null` when it is in git.
 */
import { describe, expect } from "bun:test";
import type { PipelineDocument } from "@scarn/shared-core/pipelines";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { bugReproEntry, libraryEntryRef } from "@scarn/sdk/library";
import { serialTest, unwrapAsync } from "tests/utils";
import { createRepoConversationHarness } from "tests/conversations/conversation/repo-conversation-test-support";

const bugRepro = libraryEntryRef(bugReproEntry);

const shortKey = (name: string) => `${name}-${crypto.randomUUID().slice(0, 8)}`;

describe("owner on the pipeline and automation lists", () => {
  const { h, headersFor } = createRepoConversationHarness();
  const projectId = () => h.requireSetup().projectId;
  const api = () => h.apiClient.api;
  const project = () => api().projects({ projectId: projectId() });

  const install = async (baseKey: string) => {
    const opened = await unwrapAsync(
      project().builder.conversations.post(
        { entryRef: bugRepro },
        headersFor(),
      ),
    );
    const session = project().builder.sessions({
      sessionId: parseUuidV7(opened.id),
    });
    await unwrapAsync(
      session.drafts.post(
        { entry: bugRepro, options: {}, baseKey },
        headersFor(),
      ),
    );
    const saved = await unwrapAsync(session.save.post({}, headersFor()));
    const draft = (await unwrapAsync(session.drafts.latest.get(headersFor())))
      .draft;
    if (!draft) throw new Error("Expected a draft");
    return { saved, draft };
  };

  const listPipelines = () =>
    unwrapAsync(project()["pipeline-definitions"].get(headersFor()));
  const listAutomations = () =>
    unwrapAsync(project().automations.get(headersFor()));

  serialTest(
    "an installed library setup owns its pipeline and automation; a pushed pipeline is in git",
    async () => {
      const baseKey = shortKey("bugs");
      const { saved } = await install(baseKey);
      const gitKey = shortKey("git");
      await unwrapAsync(
        api()["pipeline-definitions"].post(
          { projectId: projectId(), key: gitKey, name: "From git" },
          headersFor(),
        ),
      );

      const owner = {
        id: saved.setup.id,
        key: baseKey,
        kind: "library",
        state: "active",
        upgradeAvailable: false,
      } as const;
      const pipelines = await listPipelines();
      expect(
        pipelines.find((each) => each.id === saved.pipeline?.id)?.setup,
      ).toEqual(owner);
      expect(pipelines.find((each) => each.key === gitKey)?.setup).toBeNull();
      const automations = await listAutomations();
      expect(
        automations.find((each) => each.key === saved.automation?.key)?.setup,
      ).toEqual(owner);
    },
  );

  serialTest(
    "after a push takes the pipeline over, it is in git and the setup's automation shows graduating",
    async () => {
      const baseKey = shortKey("bugs");
      const { saved, draft } = await install(baseKey);
      const pipelineId = saved.pipeline?.id ?? "";
      await unwrapAsync(
        api()
          ["pipeline-definitions"]({
            pipelineDefinitionId: parseUuidV7(pipelineId),
          })
          .versions.post(
            {
              document: (draft.bundle.pipeline?.document ??
                {}) as unknown as PipelineDocument,
            },
            headersFor(),
          ),
      );

      const pipelines = await listPipelines();
      expect(
        pipelines.find((each) => each.id === pipelineId)?.setup,
      ).toBeNull();
      const automations = await listAutomations();
      expect(
        automations.find((each) => each.key === saved.automation?.key)?.setup,
      ).toMatchObject({
        id: saved.setup.id,
        kind: "library",
        state: "graduating",
      });
    },
  );
});

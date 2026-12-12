/**
 * `GET …/setups/:setupId/code`: a setup as SDK code. Pushing that code back
 * from a repo changes nothing a run sees: graduating by hand is a no-op.
 */
import { afterAll, describe, expect } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import { createApp } from "@scarn/api/app";
import { pushFromDirectory } from "@scarn/sdk/push";
import { bugReproEntry, libraryEntryRef } from "@scarn/sdk/library";
import {
  buildPipelineDocuments,
  scaffoldPipelineBuilderDirectory,
  STARTER_DEFAULT_AUTOMATION_FILENAME,
  STARTER_PIPELINE_FILENAME,
  STARTER_PIPELINE_JSON_FILENAME,
} from "@scarn/worker";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import type { AnyJsonObject } from "@/common/contracts/json";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import { stepDefinitions } from "@/lib/db/schema";
import { serialTest, unwrapAsync } from "tests/utils";
import { createRepoConversationHarness } from "tests/conversations/conversation/repo-conversation-test-support";
import { startOnLabel } from "../../automation/integration/automation-test-support";
import { singleStepPipelineDocument } from "../../pipeline-test-support";

const BASE_URL = "http://scarn.test";
const CORE_NODE_MODULES = resolve(import.meta.dir, "../../../../node_modules");
const bugRepro = libraryEntryRef(bugReproEntry);

const shortKey = (name: string) => `${name}-${crypto.randomUUID().slice(0, 8)}`;

const errorOf = (error: { value: unknown } | null | undefined) =>
  error?.value as
    | { code?: string; meta?: Record<string, unknown>; status?: number }
    | undefined;

type Files = { path: string; contents: string }[];

describe("a setup as code", () => {
  const { h, headersFor } = createRepoConversationHarness();
  const projectId = () => h.requireSetup().projectId;
  const api = () => h.apiClient.api;
  const project = () => api().projects({ projectId: projectId() });
  const session = (sessionId: UuidV7) =>
    project().builder.sessions({ sessionId });
  const setupApi = (setupId: string) =>
    project().setups({ setupId: parseUuidV7(setupId) });
  const getCode = (setupId: string) => setupApi(setupId).code.get(headersFor());

  const dirs: string[] = [];
  afterAll(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /** A pipeline-builder directory holding `files`, built the way the CLI builds it. */
  const builderDirectoryWith = async (files: Files) => {
    const dir = mkdtempSync(join(tmpdir(), "scarn-setup-code-"));
    dirs.push(dir);
    scaffoldPipelineBuilderDirectory(dir, "0.0.0");
    rmSync(join(dir, STARTER_PIPELINE_FILENAME));
    rmSync(join(dir, STARTER_PIPELINE_JSON_FILENAME));
    rmSync(join(dir, STARTER_DEFAULT_AUTOMATION_FILENAME));
    symlinkSync(CORE_NODE_MODULES, join(dir, "node_modules"), "dir");
    writeFileSync(join(dir, "bun.lock"), "");
    for (const file of files) {
      writeFileSync(join(dir, file.path), file.contents);
    }
    const built = await buildPipelineDocuments({
      builderDir: dir,
      files: files.map((file) => join(dir, file.path)),
    });
    if (!built.ok) {
      throw new Error(
        `Expected the rendered code to build:\n${built.files.flatMap((report) => report.errors).join("\n")}`,
      );
    }
    return dir;
  };

  const push = (dir: string) => {
    const app = createApp(createAppContext());
    const { authorization } = h.requireSetup().headers;
    return pushFromDirectory(dir, {
      baseUrl: BASE_URL,
      projectId: projectId(),
      fetch: (input, init) => {
        const request = new Request(input, init);
        request.headers.set("Authorization", authorization);
        return app.handle(request);
      },
      log: () => {},
    });
  };

  const stepVersions = async (
    keys: readonly string[],
  ): Promise<Record<string, number[]>> =>
    Object.fromEntries(
      await Promise.all(
        keys.map(async (key): Promise<[string, number[]]> => [
          key,
          (
            await getDb()
              .select({ version: stepDefinitions.version })
              .from(stepDefinitions)
              .where(
                and(
                  eq(stepDefinitions.projectId, projectId()),
                  eq(stepDefinitions.key, key),
                ),
              )
          )
            .map((row) => row.version)
            .sort(),
        ]),
      ),
    );

  /** Pushes `files` and expects nothing a run sees to change. */
  const expectPushIsNoOp = async (files: Files, stepKeys: readonly string[]) => {
    const before = await stepVersions(stepKeys);
    const dir = await builderDirectoryWith(files);
    const pushed = await push(dir);
    expect(await stepVersions(stepKeys)).toEqual(before);
    expect(pushed.publishedPipelines).toEqual([]);
    expect(pushed.publishedAutomations).toEqual([]);
    return pushed;
  };

  const saveThroughSession = async (
    open: { entryRef: string } | { body: string },
    drafted: Parameters<ReturnType<typeof session>["drafts"]["post"]>[0],
  ) => {
    const opened = await unwrapAsync(
      project().builder.conversations.post(open, headersFor()),
    );
    const sessionId = parseUuidV7(opened.id);
    await unwrapAsync(session(sessionId).drafts.post(drafted, headersFor()));
    const saved = await unwrapAsync(session(sessionId).save.post({}, headersFor()));
    const draft = (
      await unwrapAsync(session(sessionId).drafts.latest.get(headersFor()))
    ).draft;
    if (!draft) throw new Error("Expected a draft");
    return { saved, draft };
  };

  serialTest(
    "an active library setup renders as its library entry",
    async () => {
      const baseKey = shortKey("bugs");
      const installed = await unwrapAsync(
        project().setups.post(
          { entryRef: bugRepro, options: {}, baseKey },
          headersFor(),
        ),
      );

      const code = await unwrapAsync(getCode(installed.setup.id));

      expect(code.files.map((file) => file.path)).toEqual([`${baseKey}.ts`]);
      expect(code.files[0]?.contents).toContain("buildLibraryEntry");
    },
  );

  serialTest(
    "a custom setup's code, pushed back, changes nothing a run sees",
    async () => {
      const stepKey = shortKey("step");
      const pipelineKey = shortKey("pipeline");
      const { saved } = await saveThroughSession(
        { body: "Design me a pipeline." },
        {
          steps: [
            {
              key: stepKey,
              name: "Builder step",
              description: "Step saved by a builder bundle",
              prompt: "Return a result payload.",
              version: 1,
              kind: "user_defined",
              inputSchemaJson: { type: "object" },
              resultSchemaJson: { type: "object" },
              errors: [],
              retry: [{ on: ["Scarn.All"], maxAttempts: 2 }],
              grants: [],
              maxTurns: 5,
              grantRequests: false,
              status: "active",
              base: null,
            },
          ],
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
        },
      );
      const setupId = saved.setup.id;

      const code = await unwrapAsync(getCode(setupId));
      expect(code.files.map((file) => file.path)).toEqual([`${pipelineKey}.ts`]);

      const pushed = await expectPushIsNoOp(code.files, [stepKey]);
      expect(pushed.pushedSteps).toBe(1);
      expect(pushed.unchangedPipelines).toEqual([pipelineKey]);
      expect(pushed.unchangedAutomations).toEqual([pipelineKey]);

      const after = await unwrapAsync(setupApi(setupId).get(headersFor()));
      expect(after.state).toBe("graduated");
      expect(after.keys.filter((key) => key.ownedUntil === null)).toEqual([]);
    },
    60_000,
  );

  serialTest(
    "a graduating library setup renders the keys it still owns, custom-style",
    async () => {
      const baseKey = shortKey("bugs");
      const { saved, draft } = await saveThroughSession(
        { entryRef: bugRepro },
        { entry: bugRepro, options: {}, baseKey },
      );
      const setupId = saved.setup.id;
      const [first, ...rest] = draft.bundle.steps;
      if (!first || rest.length === 0) {
        throw new Error("bug-repro must build at least two steps");
      }
      const { base, ...firstBody } = first;
      void base;
      await unwrapAsync(
        api()["step-definitions"].put(
          { ...firstBody, prompt: "Pushed from git.", projectId: projectId() },
          headersFor(),
        ),
      );
      expect((await unwrapAsync(setupApi(setupId).get(headersFor()))).state).toBe(
        "graduating",
      );

      const code = await unwrapAsync(getCode(setupId));

      expect(code.files.map((file) => file.path)).toEqual([`${baseKey}.ts`]);
      const contents = code.files[0]?.contents ?? "";
      expect(contents).not.toContain("buildLibraryEntry");
      for (const step of rest) {
        expect(contents).toContain(JSON.stringify(step.key));
      }
      expect(contents).not.toContain(`key: ${JSON.stringify(first.key)}`);
    },
  );

  serialTest("a setup in another project is 404", async () => {
    const { error } = await project()
      .setups({ setupId: parseUuidV7("01890000-0000-7000-8000-000000000000") })
      .code.get(headersFor());
    expect(error?.status).toBe(404);
    expect(errorOf(error)?.code).toBe("SETUP_NOT_FOUND");
  });
});

/**
 * A library setup's own actions (setups-and-library decisions 20–23):
 * Reconfigure and Upgrade rebuild it, writing only what changed, and
 * Uninstall archives what it owns. Each refuses, writing nothing, when a
 * definition outside the setup would break.
 */
import type { AutomationDocument } from "@scarn/shared-core/automations";
import { beforeAll, describe, expect } from "bun:test";
import { and, desc, eq } from "drizzle-orm";
import { createApp } from "@scarn/api/app";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@/common/contracts/uuid-v7";
import type { AnyJsonValue } from "@/common/contracts/json";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import {
  automations,
  pipelineGraphs,
  setupKeys,
  stepDefinitions,
} from "@/lib/db/schema";
import { createScarnTreaty } from "tests/treaty";
import { serialTest, unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import {
  buildAgentStepDefinitionPayload,
  createPipelineFromDocument,
  singleStepPipelineDocument,
} from "../../pipeline-test-support";
import { projectAutomationDocument } from "../../automation/integration/automation-test-support";
import { installRowCounts } from "./install-library-setup-support";

const SDK_VERSION = "1.4.2";
const NEWER_SDK_VERSION = "1.5.0";
const INTEGRITY = `sha512-${Buffer.alloc(64, 7).toString("base64")}`;
const NEWER_INTEGRITY = `sha512-${Buffer.alloc(64, 9).toString("base64")}`;

type Client = ReturnType<typeof createScarnTreaty>;

const clientWith = (overrides: Parameters<typeof createAppContext>[0]) =>
  createScarnTreaty(createApp(createAppContext(overrides)));

const errorOf = (error: { value: unknown } | null | undefined) =>
  error?.value as
    | { code?: string; meta?: Record<string, unknown>; status?: number }
    | undefined;

const WEB_REPRO = "scarn/web-repro-playwright";
const webReproOptions = (additionalInstructions = "") => ({
  appAccessInstructions: "Open http://localhost:3000.",
  additionalInstructions,
});
const webReproArgs = {
  title: { value: "Checkout fails" },
  description: { value: null },
};

describe("a library setup's actions", () => {
  let api: Client;
  let newerApi: Client;
  let headers: { authorization: string };
  let projectId: UuidV7;

  beforeAll(async () => {
    api = clientWith({
      libraryPackageInfo: { version: SDK_VERSION, integrity: INTEGRITY },
    });
    newerApi = clientWith({
      libraryPackageInfo: {
        version: NEWER_SDK_VERSION,
        integrity: NEWER_INTEGRITY,
      },
    });
    const owner = await createTestUserAndSession({
      email: `setup-actions-${crypto.randomUUID()}@example.com`,
    });
    headers = owner.authHeaders;
    const project = await unwrapAsync(
      api.api.projects.post(
        {
          name: "Setup actions project",
          description: "Project for setup actions",
          gitUrl: "https://github.com/example/test-project.git",
        },
        { headers },
      ),
    );
    projectId = parseUuidV7(project.id);
  });

  const project = (client: Client = api) =>
    client.api.projects({ projectId });
  const setupApi = (setupId: string, client: Client = api) =>
    project(client).setups({ setupId: parseUuidV7(setupId) });

  const uniqueBase = (name: string) =>
    `${name}-${crypto.randomUUID().slice(0, 8)}`;

  const install = async (
    entryRef: string,
    options: AnyJsonValue,
    baseKey: string,
  ) =>
    await unwrapAsync(
      project().setups.post({ entryRef, options, baseKey }, { headers }),
    );

  const reconfigure = (
    setupId: string,
    options: AnyJsonValue,
    client: Client = api,
  ) => setupApi(setupId, client).reconfigure.post({ options }, { headers });

  const upgrade = (setupId: string, client: Client = api) =>
    setupApi(setupId, client).upgrade.post(undefined, { headers });

  const uninstall = (setupId: string) =>
    setupApi(setupId).delete(undefined, { headers });

  const getSetup = (setupId: string, client: Client = api) =>
    unwrapAsync(setupApi(setupId, client).get({ headers }));

  const rowCounts = () => installRowCounts(projectId);

  const stepRows = async (key: string) =>
    await getDb()
      .select()
      .from(stepDefinitions)
      .where(
        and(
          eq(stepDefinitions.projectId, projectId),
          eq(stepDefinitions.key, key),
        ),
      )
      .orderBy(desc(stepDefinitions.version));

  const pipelineRow = async (key: string) =>
    (
      await getDb()
        .select()
        .from(pipelineGraphs)
        .where(
          and(
            eq(pipelineGraphs.projectId, projectId),
            eq(pipelineGraphs.key, key),
          ),
        )
    )[0];

  const automationRow = async (key: string) =>
    (
      await getDb()
        .select()
        .from(automations)
        .where(
          and(eq(automations.projectId, projectId), eq(automations.key, key)),
        )
    )[0];

  serialTest(
    "Reconfigure writes only what changed and keeps the automation's enabled state",
    async () => {
      const baseKey = uniqueBase("bug-repro");
      const installed = await install("scarn/bug-repro", {}, baseKey);
      await unwrapAsync(
        project()
          .automations({ key: baseKey })
          .disable.post(undefined, { headers }),
      );
      const before = await rowCounts();

      const reconfigured = await unwrapAsync(reconfigure(installed.setup.id, {}));

      expect(await rowCounts()).toEqual(before);
      expect(reconfigured.steps).toEqual(installed.steps);
      expect(reconfigured.pipeline).toEqual(installed.pipeline);
      expect(reconfigured.automation).toMatchObject({
        versionId: installed.automation?.versionId,
        enabled: false,
      });
      expect(reconfigured.archived).toEqual([]);
      expect((await automationRow(baseKey))?.enabled).toBe(false);
    },
  );

  serialTest(
    "Reconfigure with new options versions the changed step and repins the pipeline",
    async () => {
      const baseKey = uniqueBase("web-repro");
      const installed = await install(WEB_REPRO, webReproOptions(), baseKey);
      const before = await rowCounts();

      const reconfigured = await unwrapAsync(
        reconfigure(installed.setup.id, webReproOptions("Focus on checkout.")),
      );

      expect(await rowCounts()).toEqual({
        ...before,
        steps: before.steps + 1,
        pipelineVersions: before.pipelineVersions + 1,
      });
      expect(reconfigured.steps[0]?.version).toBe(
        (installed.steps[0]?.version ?? 0) + 1,
      );
      const [latest] = await stepRows(`${baseKey}-run`);
      expect(latest).toMatchObject({
        setupId: installed.setup.id,
        origin: `library:${WEB_REPRO}@${SDK_VERSION}`,
        status: "active",
      });
      expect(latest?.prompt).toContain("Focus on checkout.");
      expect(reconfigured.setup).toMatchObject({
        kind: "library",
        options: webReproOptions("Focus on checkout."),
      });
    },
  );

  serialTest(
    "Reconfigure archives an owned definition the build no longer returns",
    async () => {
      const baseKey = uniqueBase("web-repro");
      const installed = await install(WEB_REPRO, webReproOptions(), baseKey);
      const [run] = await stepRows(`${baseKey}-run`);
      if (!run) throw new Error("Expected the installed step");
      const droppedKey = `${baseKey}-dropped`;
      await getDb()
        .insert(stepDefinitions)
        .values({ ...run, id: createUuidV7(), key: droppedKey, version: 1 });
      await getDb().insert(setupKeys).values({
        setupId: parseUuidV7(installed.setup.id),
        projectId,
        definitionKind: "step",
        key: droppedKey,
      });

      const reconfigured = await unwrapAsync(
        reconfigure(installed.setup.id, webReproOptions()),
      );

      expect(reconfigured.archived).toEqual([
        { definitionKind: "step", key: droppedKey },
      ]);
      expect((await stepRows(droppedKey)).map((row) => row.status)).toEqual([
        "archived",
      ]);
      expect((await stepRows(`${baseKey}-run`))[0]?.status).toBe("active");
    },
  );

  serialTest(
    "a rebuild that changes a schema a git pipeline uses is a 409 naming it, writing nothing",
    async () => {
      const baseKey = uniqueBase("web-repro");
      const installed = await install(WEB_REPRO, webReproOptions(), baseKey);
      const stepKey = `${baseKey}-run`;
      const gitPipelineKey = uniqueBase("git-pipeline");
      const gitPipeline = singleStepPipelineDocument(gitPipelineKey, stepKey);
      await createPipelineFromDocument(api, headers, projectId, {
        ...gitPipeline,
        start: { ...gitPipeline.start, args: webReproArgs },
      });
      const [run] = await stepRows(stepKey);
      await getDb()
        .update(stepDefinitions)
        .set({ inputSchemaJson: { type: "object" } })
        .where(eq(stepDefinitions.id, parseUuidV7(run?.id ?? "")));
      const before = await rowCounts();

      const { error } = await reconfigure(
        installed.setup.id,
        webReproOptions("Changed."),
      );

      expect(errorOf(error)).toMatchObject({
        status: 409,
        code: "SETUP_REBUILD_BREAKS_DEPENDENTS",
        meta: {
          dependents: [
            {
              definitionKind: "pipeline",
              key: gitPipelineKey,
              owner: { kind: "git" },
              uses: { definitionKind: "step", key: stepKey },
              reason: "schema_changed",
            },
          ],
        },
      });
      expect(await rowCounts()).toEqual(before);
      expect(await getSetup(installed.setup.id)).toMatchObject({
        options: webReproOptions(),
      });
    },
  );

  serialTest(
    "Uninstall refuses while a git automation routes to the setup's pipeline, then archives everything",
    async () => {
      const baseKey = uniqueBase("web-repro");
      const installed = await install(WEB_REPRO, webReproOptions(), baseKey);
      const gitAutomationKey = uniqueBase("git-automation");
      const publish = (routes: object[]) =>
        unwrapAsync(
          project()
            .automations({ key: gitAutomationKey })
            .put(
              {
                document: projectAutomationDocument(gitAutomationKey, [
                  {
                    key: "start",
                    event: "workItem.created",
                    next: { routes },
                  },
                ]) as unknown as AutomationDocument,
              },
              { headers },
            ),
        );
      await publish([
        { kind: "pipeline", to: baseKey, on: "workItem", args: webReproArgs },
      ]);
      const before = await rowCounts();

      const { error } = await uninstall(installed.setup.id);

      expect(errorOf(error)).toMatchObject({
        status: 409,
        code: "SETUP_HAS_DEPENDENTS",
        meta: {
          dependents: [
            {
              definitionKind: "automation",
              key: gitAutomationKey,
              owner: { kind: "git" },
              uses: { definitionKind: "pipeline", key: baseKey },
            },
          ],
        },
      });
      expect(await rowCounts()).toEqual(before);

      await publish([{ kind: "skip" }]);
      const uninstalled = await unwrapAsync(uninstall(installed.setup.id));

      expect(uninstalled.setup.archivedAt).not.toBeNull();
      expect(
        uninstalled.archived
          .map((ref) => `${ref.definitionKind}:${ref.key}`)
          .sort(),
      ).toEqual([`pipeline:${baseKey}`, `step:${baseKey}-run`]);
      expect(
        (await stepRows(`${baseKey}-run`)).every(
          (row) => row.status === "archived",
        ),
      ).toBe(true);
      expect((await pipelineRow(baseKey))?.archivedAt).not.toBeNull();
      expect((await getSetup(installed.setup.id)).archivedAt).not.toBeNull();

      const again = await uninstall(installed.setup.id);
      expect(errorOf(again.error)).toMatchObject({
        status: 409,
        code: "SETUP_NOT_ACTIVE",
      });
    },
  );

  serialTest("Uninstall disables the setup's automation", async () => {
    const baseKey = uniqueBase("bug-repro");
    const installed = await install("scarn/bug-repro", {}, baseKey);
    expect((await automationRow(baseKey))?.enabled).toBe(true);

    await unwrapAsync(uninstall(installed.setup.id));

    expect((await automationRow(baseKey))?.enabled).toBe(false);
  });

  serialTest(
    "Upgrade is offered when the server's SDK is newer, and moves the setup to it",
    async () => {
      const baseKey = uniqueBase("jira-import");
      const options = {
        site: "https://acme.atlassian.net",
        projectKeys: ["ABC"],
      };
      const installed = await install("scarn/jira-import", options, baseKey);
      expect(installed.setup.upgradeAvailable).toBe(false);
      expect((await getSetup(installed.setup.id, newerApi)).upgradeAvailable).toBe(
        true,
      );

      const upgraded = await unwrapAsync(upgrade(installed.setup.id, newerApi));

      expect(upgraded.setup).toMatchObject({
        kind: "library",
        resolvedVersion: NEWER_SDK_VERSION,
        versionSpec: NEWER_SDK_VERSION,
        upgradeAvailable: false,
      });
      const [step] = await stepRows(`${baseKey}-import`);
      expect(step).toMatchObject({
        origin: `library:scarn/jira-import@${NEWER_SDK_VERSION}`,
        setupId: installed.setup.id,
      });
      expect(step?.entrypointJson).toMatchObject({
        versionSpec: NEWER_SDK_VERSION,
        resolvedVersion: NEWER_SDK_VERSION,
        integrity: NEWER_INTEGRITY,
      });
      expect((await automationRow(baseKey))?.enabled).toBe(true);

      const { error } = await reconfigure(installed.setup.id, options);
      expect(errorOf(error)).toMatchObject({
        status: 409,
        code: "SETUP_UPGRADE_REQUIRED",
      });
    },
  );

  serialTest("Upgrade on a graduating setup is a 409", async () => {
    const baseKey = uniqueBase("bug-repro");
    const installed = await install("scarn/bug-repro", {}, baseKey);
    const [first] = installed.steps;
    if (!first) throw new Error("Expected an installed step");
    await unwrapAsync(
      api.api["step-definitions"].put(
        buildAgentStepDefinitionPayload(projectId, first.key),
        { headers },
      ),
    );
    expect((await getSetup(installed.setup.id, newerApi)).state).toBe(
      "graduating",
    );
    expect((await getSetup(installed.setup.id, newerApi)).upgradeAvailable).toBe(
      false,
    );
    const before = await rowCounts();

    const { error } = await upgrade(installed.setup.id, newerApi);

    expect(errorOf(error)).toMatchObject({
      status: 409,
      code: "SETUP_NOT_ACTIVE",
    });
    expect(await rowCounts()).toEqual(before);
  });
});

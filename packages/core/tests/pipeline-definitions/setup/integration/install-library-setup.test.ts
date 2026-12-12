/**
 * Installing a library entry as a setup (setups-and-library decision 16):
 * one transaction writes the steps, pipeline and automation owned by the
 * setup and turns it on; a clash, a work-item automation or a missing
 * package integrity writes nothing.
 */
import { beforeAll, describe, expect } from "bun:test";
import { and, eq, inArray } from "drizzle-orm";
import { createApp } from "@scarn/api/app";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import type { AnyJsonValue } from "@/common/contracts/json";
import {
  automations,
  automationVersions,
  pipelineGraphs,
  pipelineGraphVersions,
  stepDefinitions,
} from "@/lib/db/schema";
import { createScarnTreaty } from "tests/treaty";
import { serialTest, unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import { buildAgentStepDefinitionPayload } from "../../pipeline-test-support";
import {
  FailingAddKeysSetupRepo,
  installRowCounts,
} from "./install-library-setup-support";

const SDK_VERSION = "1.4.2";
const INTEGRITY = `sha512-${Buffer.alloc(64, 7).toString("base64")}`;

type Client = ReturnType<typeof createScarnTreaty>;

const clientWith = (overrides: Parameters<typeof createAppContext>[0]) =>
  createScarnTreaty(createApp(createAppContext(overrides)));

const errorOf = (error: { value: unknown } | null | undefined) =>
  error?.value as
    | { code?: string; meta?: Record<string, unknown>; status?: number }
    | undefined;

describe("installing a library setup", () => {
  let api: Client;
  let noIntegrityApi: Client;
  let failingApi: Client;
  let headers: { authorization: string };
  let userId: UuidV7;
  let projectId: UuidV7;

  beforeAll(async () => {
    api = clientWith({
      libraryPackageInfo: { version: SDK_VERSION, integrity: INTEGRITY },
    });
    noIntegrityApi = clientWith({
      libraryPackageInfo: { version: SDK_VERSION, integrity: null },
    });
    failingApi = clientWith({
      libraryPackageInfo: { version: SDK_VERSION, integrity: INTEGRITY },
      setupRepo: new FailingAddKeysSetupRepo(),
    });
    const owner = await createTestUserAndSession({
      email: `setup-install-${crypto.randomUUID()}@example.com`,
    });
    headers = owner.authHeaders;
    userId = parseUuidV7(owner.userId);
    const project = await unwrapAsync(
      api.api.projects.post(
        {
          name: "Setup install project",
          description: "Project for library installs",
          gitUrl: "https://github.com/example/test-project.git",
        },
        { headers },
      ),
    );
    projectId = parseUuidV7(project.id);
  });

  const install = (
    body: { entryRef: string; options: AnyJsonValue; baseKey?: string },
    client: Client = api,
  ) =>
    client.api
      .projects({ projectId })
      .setups.post(
        body,
        { headers },
      );

  const uniqueBase = (name: string) =>
    `${name}-${crypto.randomUUID().slice(0, 8)}`;

  const rowCounts = () => installRowCounts(projectId);

  serialTest(
    "installs bug-repro in one go and turns it on, owned by the setup and recorded as the installer's",
    async () => {
      const baseKey = uniqueBase("bug-repro");
      const installed = await unwrapAsync(
        install({ entryRef: "scarn/bug-repro", options: {}, baseKey }),
      );

      expect(installed.setup).toMatchObject({
        kind: "library",
        key: baseKey,
        entryRef: "scarn/bug-repro",
        versionSpec: SDK_VERSION,
        resolvedVersion: SDK_VERSION,
        state: "active",
        createdByUserId: userId,
      });
      expect(installed.steps).toHaveLength(4);
      expect(installed.pipeline?.key).toBe(baseKey);
      expect(installed.automation).toMatchObject({
        key: baseKey,
        enabled: true,
      });
      const expectedKeys: string[] = [
        ...installed.steps.map((step) => `step:${step.key}`),
        `pipeline:${baseKey}`,
        `automation:${baseKey}`,
      ];
      expect(
        installed.setup.keys
          .map((key) => `${key.definitionKind}:${key.key}`)
          .sort(),
      ).toEqual(expectedKeys.sort());

      const origin = `library:scarn/bug-repro@${SDK_VERSION}`;
      const setupId = installed.setup.id;
      const db = getDb();
      const steps = await db
        .select()
        .from(stepDefinitions)
        .where(
          and(
            eq(stepDefinitions.projectId, projectId),
            inArray(
              stepDefinitions.key,
              installed.steps.map((step) => step.key),
            ),
          ),
        );
      expect(steps).toHaveLength(4);
      for (const step of steps) {
        expect(step).toMatchObject({
          setupId,
          origin,
          createdByUserId: userId,
          status: "active",
        });
      }

      const [pipeline] = await db
        .select()
        .from(pipelineGraphs)
        .where(eq(pipelineGraphs.id, parseUuidV7(installed.pipeline?.id ?? "")));
      expect(pipeline).toMatchObject({
        setupId,
        currentVersionId: installed.pipeline?.versionId,
      });
      const [pipelineVersion] = await db
        .select()
        .from(pipelineGraphVersions)
        .where(
          eq(
            pipelineGraphVersions.id,
            parseUuidV7(installed.pipeline?.versionId ?? ""),
          ),
        );
      expect(pipelineVersion).toMatchObject({
        origin,
        createdByUserId: userId,
        status: "active",
      });

      const [automation] = await db
        .select()
        .from(automations)
        .where(eq(automations.id, parseUuidV7(installed.automation?.id ?? "")));
      expect(automation).toMatchObject({
        setupId,
        enabled: true,
        enabledByUserId: userId,
        scope: "project",
      });
      const [automationVersion] = await db
        .select()
        .from(automationVersions)
        .where(
          eq(
            automationVersions.id,
            parseUuidV7(installed.automation?.versionId ?? ""),
          ),
        );
      expect(automationVersion).toMatchObject({
        origin,
        createdByUserId: userId,
        status: "active",
      });
    },
  );

  serialTest("installs the same entry twice under two base keys", async () => {
    const first = await unwrapAsync(
      install({
        entryRef: "scarn/bug-repro",
        options: {},
        baseKey: uniqueBase("a"),
      }),
    );
    const second = await unwrapAsync(
      install({
        entryRef: "scarn/bug-repro",
        options: {},
        baseKey: uniqueBase("b"),
      }),
    );
    expect(second.setup.id).not.toBe(first.setup.id);
    expect(second.automation?.enabled).toBe(true);
    expect(second.steps.map((step) => step.key)).not.toEqual(
      first.steps.map((step) => step.key),
    );
  });

  serialTest(
    "a step key pushed from git clashes: 409 naming git, a free base key suggested, nothing written",
    async () => {
      const baseKey = uniqueBase("bug-repro");
      await unwrapAsync(
        api.api["step-definitions"].post(
          buildAgentStepDefinitionPayload(
            projectId,
            `${baseKey}-reproduce-bug`,
          ),
          { headers },
        ),
      );
      const before = await rowCounts();

      const { error } = await install({
        entryRef: "scarn/bug-repro",
        options: {},
        baseKey,
      });

      expect(errorOf(error)).toMatchObject({
        status: 409,
        code: "SETUP_KEY_TAKEN",
        meta: {
          clashes: [
            {
              definitionKind: "step",
              key: `${baseKey}-reproduce-bug`,
              owner: { kind: "git" },
            },
          ],
          suggestedBaseKey: `${baseKey}-2`,
        },
      });
      expect(await rowCounts()).toEqual(before);
    },
  );

  serialTest(
    "a key another setup owns clashes, naming that setup",
    async () => {
      const baseKey = uniqueBase("bug-repro");
      await unwrapAsync(
        install({ entryRef: "scarn/bug-repro", options: {}, baseKey }),
      );
      const before = await rowCounts();

      const { error } = await install({
        entryRef: "scarn/bug-repro",
        options: {},
        baseKey,
      });

      const clashes = errorOf(error)?.meta?.["clashes"];
      expect(errorOf(error)?.code).toBe("SETUP_KEY_TAKEN");
      expect(clashes).toEqual(
        expect.arrayContaining([
          {
            definitionKind: "setup",
            key: baseKey,
            owner: { kind: "setup", key: baseKey },
          },
          {
            definitionKind: "pipeline",
            key: baseKey,
            owner: { kind: "setup", key: baseKey },
          },
          {
            definitionKind: "step",
            key: `${baseKey}-reproduce-bug`,
            owner: { kind: "setup", key: baseKey },
          },
        ]),
      );
      expect(errorOf(error)?.meta?.["suggestedBaseKey"]).toBe(`${baseKey}-2`);
      expect(await rowCounts()).toEqual(before);
    },
  );

  serialTest(
    "an entry with a work-item automation is rejected with nothing written",
    async () => {
      const before = await rowCounts();
      const { error } = await install({
        entryRef: "scarn/wayfinder",
        options: {},
        baseKey: uniqueBase("wayfinder"),
      });
      expect(errorOf(error)).toMatchObject({
        status: 422,
        code: "SETUP_AUTOMATION_NOT_PROJECT_SCOPE",
      });
      expect(await rowCounts()).toEqual(before);
    },
  );

  serialTest("invalid options are a 422 naming the issue", async () => {
    const before = await rowCounts();
    const { error } = await install({
      entryRef: "scarn/jira-import",
      options: { site: "http://not-https.example.com" },
      baseKey: uniqueBase("jira"),
    });
    expect(errorOf(error)).toMatchObject({
      status: 422,
      code: "LIBRARY_OPTIONS_INVALID",
    });
    expect(await rowCounts()).toEqual(before);
  });

  serialTest("an unknown entry is a 404", async () => {
    const { error } = await install({
      entryRef: "scarn/no-such-entry",
      options: {},
    });
    expect(errorOf(error)?.status).toBe(404);
  });

  serialTest(
    "jira-import's code step is stored as a package entrypoint on the bundled SDK",
    async () => {
      const baseKey = uniqueBase("jira-import");
      const installed = await unwrapAsync(
        install({
          entryRef: "scarn/jira-import",
          options: { site: "https://acme.atlassian.net", projectKeys: ["ABC"] },
          baseKey,
        }),
      );
      const stepKey = `${baseKey}-import`;
      expect(installed.steps.map((step) => step.key)).toEqual([stepKey]);
      expect(installed.pipeline).toBeNull();
      expect(installed.automation?.enabled).toBe(true);

      const [step] = await getDb()
        .select()
        .from(stepDefinitions)
        .where(
          and(
            eq(stepDefinitions.projectId, projectId),
            eq(stepDefinitions.key, stepKey),
          ),
        );
      expect(step?.entrypointJson).toEqual({
        kind: "package",
        package: "@scarn/sdk",
        versionSpec: SDK_VERSION,
        resolvedVersion: SDK_VERSION,
        integrity: INTEGRITY,
        module: "library/jira",
        factory: "jiraIssueImport",
        options: {
          key: stepKey,
          site: "https://acme.atlassian.net",
          projectKeys: ["ABC"],
        },
      });
      expect(step?.setupId).toBe(installed.setup.id);
    },
  );

  serialTest(
    "without the package's integrity, an entry with code steps fails clearly and writes nothing",
    async () => {
      const before = await rowCounts();
      const { error } = await install(
        {
          entryRef: "scarn/jira-import",
          options: { site: "https://acme.atlassian.net", projectKeys: ["ABC"] },
          baseKey: uniqueBase("jira-import"),
        },
        noIntegrityApi,
      );
      expect(errorOf(error)).toMatchObject({
        status: 503,
        code: "LIBRARY_PACKAGE_UNAVAILABLE",
      });
      expect(await rowCounts()).toEqual(before);
    },
  );

  serialTest(
    "a failure after the definitions are written rolls the whole install back",
    async () => {
      const before = await rowCounts();
      const { error } = await install(
        {
          entryRef: "scarn/bug-repro",
          options: {},
          baseKey: uniqueBase("rollback"),
        },
        failingApi,
      );
      expect(error).toBeTruthy();
      expect(await rowCounts()).toEqual(before);
    },
  );
});

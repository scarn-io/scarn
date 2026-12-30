import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { defineConnector, Mcp } from "@scarn/sdk/connectors";
import {
  defineStep,
  Env,
  Features,
  jsonSchema,
  mcpTool,
  mcpToolCatalog,
  Repo,
  Runtime,
  z,
} from "@scarn/sdk/steps";
import {
  stepSpecToUpsertBody,
  type StepSpecUpsertBody,
} from "@scarn/sdk/steps";
import {
  buildLibraryEntry,
  libraryCatalog,
  libraryEntryRef,
  stepPackageFactory,
} from "@scarn/sdk/library";
import { collectDefinitionsFromDirectory } from "@scarn/sdk/push";
import {
  RenderError,
  renderCustomSetup,
  type CustomSetupRenderInput,
} from "../src/render/index";

const SDK_ROOT = resolve(
  dirname(fileURLToPath(import.meta.resolve("@scarn/sdk"))),
  "..",
);
const BASE_KEY = "rt";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A temp directory where `@scarn/sdk` resolves to the workspace SDK. */
function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "scarn-render-custom-test-"));
  dirs.push(dir);
  mkdirSync(join(dir, "node_modules", "@scarn"), { recursive: true });
  symlinkSync(SDK_ROOT, join(dir, "node_modules", "@scarn", "sdk"), "dir");
  return dir;
}

/** A built step as stored: package code steps carry their factory entrypoint. */
function storedBody(step: object): StepSpecUpsertBody {
  const body = stepSpecToUpsertBody(
    step as Parameters<typeof stepSpecToUpsertBody>[0],
  );
  const factory = stepPackageFactory(step);
  if (factory === undefined) return body;
  return {
    ...body,
    entrypointJson: {
      kind: "package",
      package: "@scarn/sdk",
      versionSpec: "0.0.0",
      resolvedVersion: "0.0.0",
      integrity: "sha512-AAAA",
      module: factory.module,
      factory: factory.factory,
      options: factory.options,
    },
  };
}

// eslint-disable-next-line local/no-unknown-parameter-type -- any JSON value
const documentOf = (value: unknown) =>
  value === undefined ? null : (value as { document: never }).document;

/** Renders `input`, writes it and collects it the way push does. */
async function roundTrip(input: CustomSetupRenderInput) {
  const dir = makeDir();
  const { files } = renderCustomSetup(input);
  expect(files.map((file) => file.path)).toEqual([`${input.baseKey}.ts`]);
  for (const file of files) writeFileSync(join(dir, file.path), file.contents);
  const collected = await collectDefinitionsFromDirectory(dir);
  const mod = (await import(
    pathToFileURL(join(dir, `${input.baseKey}.ts`)).href
  )) as Record<string, unknown>;

  expect(collected.steps.map((step) => step.key).sort()).toEqual(
    input.steps.map((step) => step.key).sort(),
  );
  for (const expected of input.steps) {
    const step = collected.steps.find((s) => s.key === expected.key);
    if (step === undefined) throw new Error(expected.key);
    const body = stepSpecToUpsertBody(step);
    expect({ ...body, entrypointJson: null }).toEqual({
      ...expected,
      entrypointJson: null,
    });
  }
  expect(documentOf(mod["pipeline"])).toEqual(input.pipeline as never);
  expect(documentOf(mod["automation"])).toEqual(input.automation as never);
  expect(mod["default"]).toBe(
    mod[input.pipeline !== null ? "pipeline" : "automation"],
  );
  return { files, mod };
}

describe("renderCustomSetup", () => {
  for (const entry of libraryCatalog) {
    test(`${libraryEntryRef(entry)} as a custom setup round-trips through push collection`, async () => {
      const built = buildLibraryEntry(entry, {
        options: entry.exampleOptions,
        baseKey: BASE_KEY,
      });
      const input: CustomSetupRenderInput = {
        baseKey: BASE_KEY,
        steps: built.steps.map(storedBody),
        pipeline: documentOf(built.pipeline),
        automation: documentOf(built.automation),
      };
      const first = await roundTrip(input);
      expect(renderCustomSetup(input)).toEqual({ files: first.files });

      for (const step of built.steps) {
        const factory = stepPackageFactory(step);
        if (factory === undefined) continue;
        const exported = Object.values(first.mod).find(
          (value) => (value as { key?: unknown } | null)?.key === step.key,
        );
        expect(stepPackageFactory(exported)).toEqual(factory);
      }
    }, 30_000);
  }

  test("renders MCP servers, env vars, schemas, work item and files grants", async () => {
    const step = defineStep({
      key: "rt-triage",
      name: "Triage",
      description: "Triage a bug with a browser.",
      environment: {
        runtime: Runtime.devcontainer({
          config: ".devcontainer/devcontainer.json",
        }),
        vars: {
          APP_URL: "https://example.test",
          TICKET: "{{input.ticket}}",
          GITHUB_TOKEN: Env.inherit({ secret: true }),
          SENTRY_DSN: Env.secret("sentry-dsn"),
          DEBUG: Env.inherit({
            from: "SCARN_DEBUG",
            optional: true,
            applies: "setup",
          }),
        },
      },
      repo: Repo.readWrite({
        message: "triage {{input.ticket}}",
        onPushFailure: "warn",
      }),
      agentPrompt: "Reproduce {{input.ticket}} and report.",
      input: z.object({
        ticket: z.string(),
        tags: z.array(z.string()).optional(),
      }),
      result: z.object({ reproduced: z.boolean() }),
      features: [
        Features.workItems.comment({ scope: "self" }),
        Features.workItems.label({ scope: "self", labels: ["triaged", "bug"] }),
        Features.files.read({ path: "/inputs" }),
        Features.files.write({ path: "/reports", overwrite: true }),
        Features.files.saveOutputs({
          from: "report/**",
          to: "/reports/weekly",
        }),
      ],
      connectors: {
        browser: defineConnector({
          id: "browser",
          label: "Browser",
          description: "Playwright.",
          backend: Mcp.local(["npx", "-y", "@playwright/mcp@0.0.68"], {
            environment: {
              TOKEN: Env.secret("BROWSER_TOKEN"),
              MODE: "headless",
            },
          }),
          healthChecks: {
            navigate: {
              tool: "browser_navigate",
              args: { url: "about:blank" },
            },
          },
        }),
        tracker: defineConnector({
          id: "tracker",
          label: "Tracker",
          description: "The tracker.",
          backend: Mcp.remote("https://mcp.example.test/mcp", {
            headers: {
              Authorization: Env.template`Bearer ${Env.inherit({
                from: "TRACKER_TOKEN",
                secret: true,
                optional: true,
              })}`,
            },
          }),
        }),
        docs: defineConnector({
          id: "wiki",
          label: "Notion",
          description: "Notion.",
          backend: Mcp.ref("notion", { timeout: { startup: 30_000 } }),
          auth: { oauth: { type: "oauth" } },
        }),
      },
      errors: ["NotReproducible"],
      retry: [{ on: ["NotReproducible"], maxAttempts: 2 }],
      turns: { until: "finished", max: 5 },
      concurrency: { max: 2, waiting: 1, per: "project" },
    });
    const docs = mcpToolCatalog({
      source: { server: "docs" },
      tools: {
        search: mcpTool({
          name: "search",
          input: z.object({ query: z.string() }),
          output: z.object({ hits: z.array(z.string()) }),
        }),
      },
    });
    const search = defineConnector({
      id: "docs",
      label: "Docs",
      description: "The docs.",
      backend: Mcp.remote("https://docs.example.test/mcp", {
        headers: { "X-Key": Env.inherit({ from: "DOCS_KEY", secret: true }) },
      }),
      tools: docs,
    }).tools.search.step({
      key: "rt-search",
      inputSchema: jsonSchema({
        type: "object",
        properties: { q: { $ref: "#/$defs/q" } },
        $defs: { q: { type: "string" } },
      }),
      args: ({ input }) => ({ query: (input as { q: string }).q }),
    });
    const { files } = await roundTrip({
      baseKey: BASE_KEY,
      steps: [storedBody(step), storedBody(search)],
      pipeline: null,
      automation: null,
    });
    const contents = files.map((file) => file.contents).join("\n");
    expect(contents).toContain(
      'import { Auth, defineConnector, Mcp } from "@scarn/sdk/connectors";',
    );
    expect(contents).toContain("connectors: {");
    expect(contents).not.toContain("defineMcp");
    expect(contents).not.toContain("{env:");
  }, 30_000);

  test("renders an image runtime as Runtime.image(ref)", async () => {
    const step = defineStep({
      key: "rt-image",
      name: "Image",
      environment: { runtime: Runtime.image("ghcr.io/acme/agent:1") },
      agentPrompt: "Do it.",
    });
    const { files } = await roundTrip({
      baseKey: BASE_KEY,
      steps: [storedBody(step)],
      pipeline: null,
      automation: null,
    });
    expect(files.map((file) => file.contents).join("\n")).toContain(
      'Runtime.image("ghcr.io/acme/agent:1")',
    );
  }, 30_000);

  test("renders a commit repo as Repo.commit(sha)", async () => {
    const sha = "0123456789abcdef0123456789abcdef01234567";
    const { files } = await roundTrip({
      baseKey: BASE_KEY,
      steps: [
        storedBody(
          defineStep({
            key: "rt-static",
            name: "Static",
            repo: Repo.commit(sha),
            agentPrompt: "Do it.",
          }),
        ),
        storedBody(
          defineStep({
            key: "rt-token",
            name: "Token",
            input: z.object({ sha: z.string() }),
            repo: ({ input }) =>
              Repo.commit(input.sha, { gitCredentials: "none" }),
            agentPrompt: "Do it.",
          }),
        ),
      ],
      pipeline: null,
      automation: null,
    });
    const contents = files.map((file) => file.contents).join("\n");
    expect(contents).toContain(`Repo.commit("${sha}")`);
    expect(contents.replace(/\s+/gu, " ")).toContain(
      'Repo.commit("{{input.sha}}", { "gitCredentials": "none" })',
    );
  }, 30_000);

  const agentBody = (): StepSpecUpsertBody =>
    stepSpecToUpsertBody(
      defineStep({ key: "rt-a", name: "A", agentPrompt: "Do it." }),
    );

  test("throws on a code step that lives in the repo", () => {
    expect(() =>
      renderCustomSetup({
        baseKey: BASE_KEY,
        steps: [
          {
            ...agentBody(),
            kind: "code",
            prompt: null,
            entrypointJson: { sourceFile: "steps.ts" },
          },
        ],
        pipeline: null,
        automation: null,
      }),
    ).toThrow(/already lives in the repo/u);
  });

  test("throws when the rendered code wouldn't reproduce the stored step", () => {
    expect(() =>
      renderCustomSetup({
        baseKey: BASE_KEY,
        steps: [
          {
            ...agentBody(),
            healthChecksJson: [
              { kind: "tool", name: "x", tool: "ping", mcp: "other" },
            ] as never,
            opencodeMcpJson: { ghost: { type: "ref" } } as never,
          },
        ],
        pipeline: null,
        automation: null,
      }),
    ).toThrow(RenderError);
  });

  test("throws on grants the prompt has no sections for", () => {
    expect(() =>
      renderCustomSetup({
        baseKey: BASE_KEY,
        steps: [
          {
            ...agentBody(),
            grants: [
              { resource: "workItem", action: "comment", scope: "self" },
            ],
          },
        ],
        pipeline: null,
        automation: null,
      }),
    ).toThrow(/work item grants' sections/u);
  });

  test("throws on named concurrency groups", () => {
    expect(() =>
      renderCustomSetup({
        baseKey: BASE_KEY,
        steps: [{ ...agentBody(), concurrencyGroups: ["shared"] }],
        pipeline: null,
        automation: null,
      }),
    ).toThrow(/concurrency groups/u);
  });
});

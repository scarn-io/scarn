import { beforeAll, describe, expect } from "bun:test";
import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  createEnvironmentsTestClient,
  createEnvironmentsTestProject,
  createEnvironmentsTestUser,
  environmentContent,
  putStepUsingEnvironment,
  uniqueEnvironmentName,
  type EnvironmentsTestUser,
} from "../../environment/integration/environment-test-support";
import { createPipelineFromDocument } from "../../pipeline-test-support";

type StepBody = Record<string, unknown>;

describe("pipeline version step summaries", () => {
  const apiClient = createEnvironmentsTestClient();
  let owner: EnvironmentsTestUser;
  let projectId: UuidV7;

  const environment = (name: string) =>
    apiClient.api.projects({ projectId }).environments({ name });

  const putStep = async (key: string, body: StepBody) =>
    await unwrapAsync(
      apiClient.api["step-definitions"].put(
        {
          projectId,
          key,
          name: `Step ${key}`,
          kind: "user_defined",
          version: 1,
          description: null,
          prompt: "Do the thing",
          inputSchemaJson: { type: "object", properties: {} },
          resultSchemaJson: { type: "object" },
          status: "active",
          ...body,
        } as never,
        { headers: owner.authHeaders },
      ),
    );

  const summaries = (pipelineDefinitionId: UuidV7, version: number) =>
    apiClient.api["pipeline-definitions"]({ pipelineDefinitionId })
      .versions({ version })
      ["step-summaries"].get({ headers: owner.authHeaders });

  beforeAll(async () => {
    owner = await createEnvironmentsTestUser("step-summaries");
    projectId = await createEnvironmentsTestProject(apiClient, owner);
  });

  concurrentTest(
    "summarizes each step node's environment and connectors",
    async () => {
      const suffix = crypto.randomUUID().slice(0, 8);
      const live = uniqueEnvironmentName();
      const gone = uniqueEnvironmentName();
      await unwrapAsync(
        environment(live).put(
          {
            content: environmentContent({
              runtime: { kind: "managed", id: "node24" },
            }),
          },
          { headers: owner.authHeaders },
        ),
      );
      await unwrapAsync(
        environment(gone).put(
          { content: environmentContent() },
          { headers: owner.authHeaders },
        ),
      );

      const keys = {
        repoDefault: `default-${suffix}`,
        host: `host-${suffix}`,
        image: `image-${suffix}`,
        managed: `managed-${suffix}`,
        named: `named-${suffix}`,
        gone: `gone-${suffix}`,
        tool: `tool-${suffix}`,
      };
      await putStep(keys.repoDefault, {
        opencodeMcpJson: {
          linear: { type: "remote", url: "https://mcp.linear.test/mcp" },
          docs: { type: "remote", url: "https://docs.example.test/mcp" },
          playwright: { type: "local", command: ["npx", "@playwright/mcp"] },
        },
      });
      await putStep(keys.host, {
        environment: { kind: "inline", runtime: { kind: "host" } },
      });
      await putStep(keys.image, {
        environment: {
          kind: "inline",
          runtime: { kind: "image", ref: "ghcr.io/example/app:1" },
        },
      });
      await putStep(keys.managed, {
        environment: {
          kind: "inline",
          runtime: { kind: "managed", id: "bun1" },
        },
      });
      await putStepUsingEnvironment(
        apiClient,
        owner.authHeaders,
        projectId,
        keys.named,
        live,
      );
      const goneStep = await putStepUsingEnvironment(
        apiClient,
        owner.authHeaders,
        projectId,
        keys.gone,
        gone,
      );
      await putStep(keys.tool, {
        kind: "mcp_tool",
        prompt: null,
        toolCallJson: {
          server: "notion",
          tool: "search",
          argsTemplate: { query: "{{input.query}}" },
          toolSchemas: { input: { type: "object" }, output: null },
        },
        opencodeMcpJson: {
          notion: { type: "remote", url: "https://mcp.notion.test/mcp" },
        },
      });

      const chain: [string, string][] = [
        ["repo-default", keys.repoDefault],
        ["host", keys.host],
        ["image", keys.image],
        ["managed", keys.managed],
        ["named", keys.named],
        ["named-again", keys.named],
        ["gone", keys.gone],
        ["tool", keys.tool],
      ];
      const nodes: PipelineDocument["nodes"] = {
        review: {
          kind: "wait",
          for: "reply",
          next: { routes: [{ to: "done" }] },
        },
        done: { kind: "succeed" },
      };
      chain.forEach(([nodeId, step], index) => {
        const following = chain[index + 1]?.[0];
        nodes[nodeId] = {
          kind: "step",
          step,
          next: {
            routes: [
              following
                ? { to: following }
                : { to: "review", args: { questions: { value: [] } } },
            ],
          },
        };
      });
      const pipeline = await createPipelineFromDocument(
        apiClient,
        owner.authHeaders,
        projectId,
        {
          schemaVersion: 1,
          key: `summaries-${suffix}`,
          start: { to: "repo-default" },
          nodes,
        },
      );
      await unwrapAsync(
        apiClient.api["step-definitions"]({
          stepDefinitionId: parseUuidV7(goneStep.id),
        }).archive.put(undefined, { headers: owner.authHeaders }),
      );
      await unwrapAsync(
        environment(gone).delete(undefined, { headers: owner.authHeaders }),
      );

      const result = await unwrapAsync(summaries(parseUuidV7(pipeline.id), 1));

      const byNode = new Map(
        result.map((summary) => [summary.nodeId, summary]),
      );
      expect([...byNode.keys()].sort()).toEqual(
        chain.map(([nodeId]) => nodeId).sort(),
      );
      const repoDefault = byNode.get("repo-default");
      expect(repoDefault).toMatchObject({
        stepKey: keys.repoDefault,
        environment: { kind: "inline", runtime: null },
      });
      expect(
        [...(repoDefault?.connectors ?? [])].sort((a, b) =>
          a.server.localeCompare(b.server),
        ),
      ).toEqual([
        { id: null, server: "docs" },
        { id: "linear", server: "linear" },
        { id: "playwright", server: "playwright" },
      ]);
      expect(byNode.get("host")?.environment).toEqual({
        kind: "inline",
        runtime: { kind: "host" },
      });
      expect(byNode.get("image")?.environment).toEqual({
        kind: "inline",
        runtime: { kind: "image", ref: "ghcr.io/example/app:1" },
      });
      expect(byNode.get("managed")?.environment).toEqual({
        kind: "inline",
        runtime: { kind: "managed", id: "bun1" },
      });
      const namedEnvironment = {
        kind: "named",
        name: live,
        runtime: { kind: "managed", id: "node24" },
      };
      expect(byNode.get("named")).toMatchObject({
        stepKey: keys.named,
        environment: namedEnvironment,
        connectors: [],
      });
      expect(byNode.get("named-again")).toMatchObject({
        stepKey: keys.named,
        environment: namedEnvironment,
      });
      expect(byNode.get("gone")?.environment).toEqual({
        kind: "named",
        name: gone,
        runtime: null,
      });
      expect(byNode.get("tool")).toEqual({
        nodeId: "tool",
        stepKey: keys.tool,
        environment: { kind: "worker" },
        connectors: [{ id: "notion", server: "notion" }],
        override: null,
      });
    },
  );

  concurrentTest(
    "a node that chooses its environment is summarized in it, with the step's as the override",
    async () => {
      const suffix = crypto.randomUUID().slice(0, 8);
      const browser = uniqueEnvironmentName();
      const staging = uniqueEnvironmentName();
      await unwrapAsync(
        environment(browser).put(
          { content: environmentContent() },
          { headers: owner.authHeaders },
        ),
      );
      await unwrapAsync(
        environment(staging).put(
          {
            content: environmentContent({
              runtime: { kind: "managed", id: "node24" },
              inputsSchemaJson: {
                type: "object",
                properties: { region: { type: "string" } },
                additionalProperties: false,
              },
            }),
          },
          { headers: owner.authHeaders },
        ),
      );
      const namedStep = `browser-${suffix}`;
      const defaultStep = `default-${suffix}`;
      await putStepUsingEnvironment(
        apiClient,
        owner.authHeaders,
        projectId,
        namedStep,
        browser,
      );
      const inlineStep = `inline-${suffix}`;
      await putStep(defaultStep, {});
      await putStep(inlineStep, {
        environment: {
          kind: "inline",
          runtime: { kind: "image", ref: "ghcr.io/example/app:1" },
        },
      });
      const pipeline = await createPipelineFromDocument(
        apiClient,
        owner.authHeaders,
        projectId,
        {
          schemaVersion: 1,
          key: `overrides-${suffix}`,
          start: { to: "chosen" },
          nodes: {
            chosen: {
              kind: "step",
              step: namedStep,
              environment: { name: staging, inputs: { region: "eu" } },
              next: { routes: [{ to: "own" }] },
            },
            own: {
              kind: "step",
              step: namedStep,
              next: { routes: [{ to: "from-default" }] },
            },
            "from-default": {
              kind: "step",
              step: defaultStep,
              environment: { name: staging },
              next: { routes: [{ to: "from-inline" }] },
            },
            "from-inline": {
              kind: "step",
              step: inlineStep,
              environment: { name: staging, inputs: { region: "us" } },
              next: { routes: [{ to: "done" }] },
            },
            done: { kind: "succeed" },
          },
        },
      );

      const result = await unwrapAsync(summaries(parseUuidV7(pipeline.id), 1));

      const byNode = new Map(
        result.map((summary) => [summary.nodeId, summary]),
      );
      const stagingEnvironment = {
        kind: "named",
        name: staging,
        runtime: { kind: "managed", id: "node24" },
      };
      expect(byNode.get("chosen")).toMatchObject({
        stepKey: namedStep,
        environment: stagingEnvironment,
        override: {
          stepEnvironment: { kind: "named", name: browser },
          inputs: { region: "eu" },
        },
      });
      expect(byNode.get("own")).toMatchObject({
        environment: {
          kind: "named",
          name: browser,
          runtime: { kind: "devcontainer" },
        },
        override: null,
      });
      expect(byNode.get("from-default")).toMatchObject({
        stepKey: defaultStep,
        environment: stagingEnvironment,
        override: { stepEnvironment: { kind: "default" }, inputs: {} },
      });
      expect(byNode.get("from-inline")).toMatchObject({
        stepKey: inlineStep,
        environment: stagingEnvironment,
        override: {
          stepEnvironment: {
            kind: "inline",
            runtime: { kind: "image", ref: "ghcr.io/example/app:1" },
          },
          inputs: { region: "us" },
        },
      });
    },
  );

  concurrentTest(
    "a pipeline or version that doesn't exist is not found",
    async () => {
      const step = `missing-${crypto.randomUUID().slice(0, 8)}`;
      await putStep(step, {});
      const pipeline = await createPipelineFromDocument(
        apiClient,
        owner.authHeaders,
        projectId,
        {
          schemaVersion: 1,
          key: `summaries-${step}`,
          start: { to: "only" },
          nodes: {
            only: { kind: "step", step, next: { routes: [{ to: "done" }] } },
            done: { kind: "succeed" },
          },
        },
      );

      const missingVersion = await summaries(parseUuidV7(pipeline.id), 2);
      const missingPipeline = await summaries(
        parseUuidV7("01900000-0000-7000-8000-000000000000"),
        1,
      );

      expect(missingVersion.error?.status).toBe(404);
      expect(missingPipeline.error?.status).toBe(404);
    },
  );
});

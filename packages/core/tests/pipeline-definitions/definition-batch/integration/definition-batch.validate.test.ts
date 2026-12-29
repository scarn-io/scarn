import { beforeAll, describe, expect } from "bun:test";
import type { AnyJsonObject } from "@/common/contracts/json";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  chainedPipelineDocument,
  buildAgentStepDefinitionPayload,
} from "../../pipeline-test-support";
import {
  createAutomationFixture,
  startOnLabel,
  type AutomationFixture,
} from "../../automation/integration/automation-test-support";

type Batch = {
  environments?: { name: string; content: AnyJsonObject }[];
  concurrencyGroups?: { key: string; content: AnyJsonObject }[];
  connectors?: AnyJsonObject[];
  steps?: AnyJsonObject[];
  pipelines?: { key: string; document: AnyJsonObject }[];
  automations?: { key: string; document: AnyJsonObject }[];
};

describe("POST /projects/:projectId/definitions/validate", () => {
  let fixture: AutomationFixture;

  beforeAll(async () => {
    fixture = await createAutomationFixture("definition-batch");
  });

  const request = (body: Batch) =>
    fixture.apiClient.api
      .projects({ projectId: fixture.projectId })
      .definitions.validate.post(body, { headers: { ...fixture.headers } });

  const validate = async (body: Batch) => await unwrapAsync(request(body));

  /** The issues without their messages, which tests don't pin. */
  const issuesOf = async (body: Batch) =>
    (await validate(body)).issues.map(({ kind, key, path, code }) => ({
      kind,
      key,
      path,
      code,
    }));

  /** One of each distinct issue, without messages. */
  const distinctIssuesOf = async (body: Batch) => [
    ...new Map(
      (await issuesOf(body)).map((issue) => [JSON.stringify(issue), issue]),
    ).values(),
  ];

  const uniqueKey = (prefix: string) =>
    `${prefix}-${crypto.randomUUID().slice(0, 8)}`;

  const stepPayload = (key: string) => {
    const { projectId, ...payload } = buildAgentStepDefinitionPayload(
      fixture.projectId,
      key,
    );
    void projectId;
    return payload;
  };

  /** Documents are sent as the JSON the CLI reads from disk. */
  const asJson = (document: object) => document as AnyJsonObject;

  const pipelineOver = (key: string, stepKey: string) => ({
    key,
    document: asJson(
      chainedPipelineDocument(key, [{ nodeId: "only", stepKey }]),
    ),
  });

  concurrentTest("an empty batch is valid", async () => {
    expect(await validate({})).toEqual({ valid: true, issues: [] });
  });

  concurrentTest("an environment with invalid content", async () => {
    expect(
      await issuesOf({
        environments: [{ name: "box", content: { inputsSchemaJson: 3 } }],
      }),
    ).toEqual([
      {
        kind: "environment",
        key: "box",
        path: "/content/inputsSchemaJson",
        code: "ENVIRONMENT_CONTENT_INVALID",
      },
    ]);
  });

  concurrentTest("an environment with an invalid name", async () => {
    expect(
      await issuesOf({ environments: [{ name: "Bad_Name", content: {} }] }),
    ).toEqual([
      {
        kind: "environment",
        key: "Bad_Name",
        path: "/name",
        code: "ENVIRONMENT_NAME_INVALID",
      },
    ]);
  });

  concurrentTest.each([
    [
      "an invalid image ref",
      { runtime: { kind: "image", ref: "Bad Ref" } },
      "/content/runtime/ref",
    ],
    [
      "a devcontainer config outside the repo",
      { runtime: { kind: "devcontainer", config: "../devcontainer.json" } },
      "/content/runtime/config",
    ],
    [
      "a reserved var name",
      {
        vars: [{ name: "SCARN_X", source: "value", value: "1", secret: false }],
      },
      "/content/vars/0/name",
    ],
    [
      "a static secret value",
      { vars: [{ name: "A", source: "value", value: "1", secret: true }] },
      "/content/vars/0/value",
    ],
  ])("an environment with %s", async (_label, content, path) => {
    expect(
      await distinctIssuesOf({ environments: [{ name: "box", content }] }),
    ).toEqual([
      {
        kind: "environment",
        key: "box",
        path,
        code: "ENVIRONMENT_CONTENT_INVALID",
      },
    ]);
  });

  concurrentTest("a step with an inline invalid runtime", async () => {
    const key = uniqueKey("step");
    const issues = await distinctIssuesOf({
      steps: [
        {
          ...stepPayload(key),
          environment: {
            kind: "inline",
            runtime: { kind: "image", ref: "Bad Ref" },
          },
        },
      ],
    });
    expect(issues).toEqual([
      {
        kind: "step",
        key,
        path: "/environment/runtime/ref",
        code: "STEP_INVALID",
      },
    ]);
  });

  concurrentTest("a step with an invalid health check", async () => {
    const key = uniqueKey("step");
    const issues = await distinctIssuesOf({
      steps: [
        {
          ...stepPayload(key),
          healthChecksJson: [
            { tool: "ping" },
            { kind: "cli", command: [], timeoutSeconds: 0 },
          ],
        },
      ],
    });
    expect(issues).toEqual([
      {
        kind: "step",
        key,
        path: "/healthChecksJson/1/timeoutSeconds",
        code: "STEP_INVALID",
      },
      {
        kind: "step",
        key,
        path: "/healthChecksJson/1/command",
        code: "STEP_INVALID",
      },
    ]);
  });

  concurrentTest("a step with an invalid repo", async () => {
    const key = uniqueKey("step");
    expect(
      await distinctIssuesOf({
        steps: [
          {
            ...stepPayload(key),
            repo: { mode: "readWrite", message: "deploy {{env.API_TOKEN}}" },
          },
        ],
      }),
    ).toEqual([
      { kind: "step", key, path: "/repo/message", code: "STEP_INVALID" },
    ]);
  });

  concurrentTest("a step with a plaintext MCP header", async () => {
    const key = uniqueKey("step");
    expect(
      await distinctIssuesOf({
        steps: [
          {
            ...stepPayload(key),
            opencodeMcpJson: {
              api: {
                type: "remote",
                url: "https://mcp.acme.test/mcp",
                headers: { Authorization: "Bearer sk-live" },
              },
            },
          },
        ],
      }),
    ).toEqual([
      {
        kind: "step",
        key,
        path: "/opencodeMcpJson/api/headers/Authorization",
        code: "STEP_INVALID",
      },
    ]);
  });

  concurrentTest.each([
    ["an invalid max", "lane", { max: 0, waiting: 1 }, "/content/max"],
    ["a fractional max", "lane", { max: 1.5, waiting: 1 }, "/content/max"],
    ["a negative waiting", "lane", { max: 1, waiting: -1 }, "/content/waiting"],
    [
      "an unknown per",
      "lane",
      { per: "repo", max: 1, waiting: 0 },
      "/content/per",
    ],
    ["an invalid key", "-Lane", { max: 1, waiting: 0 }, "/key"],
  ])("a concurrency group with %s", async (_label, key, content, path) => {
    expect(await issuesOf({ concurrencyGroups: [{ key, content }] })).toEqual([
      {
        kind: "concurrencyGroup",
        key,
        path,
        code: "CONCURRENCY_GROUP_INVALID",
      },
    ]);
  });

  concurrentTest("a connector with an invalid health check", async () => {
    const { issues } = await validate({
      connectors: [
        {
          id: "my-tracker",
          label: "Tracker",
          description: "A tracker.",
          options: [],
          backend: { type: "mcp-local", command: ["tracker-mcp"] },
          healthChecks: [{ name: "ping", tool: "ping", timeoutSeconds: 0 }],
        },
      ],
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      kind: "connector",
      key: "my-tracker",
      code: "PROJECT_CONNECTOR_INVALID",
    });
    expect(issues[0]?.message).toMatch(/^healthChecks\.ping\.timeoutSeconds: /);
  });

  concurrentTest("a connector missing its fields", async () => {
    const issues = await issuesOf({ connectors: [{ id: "my-tracker" }] });
    expect(issues.length).toBeGreaterThan(0);
    for (const issue of issues) {
      expect(issue).toEqual({
        kind: "connector",
        key: "my-tracker",
        path: "",
        code: "PROJECT_CONNECTOR_INVALID",
      });
    }
  });

  concurrentTest("a step missing its name", async () => {
    const key = uniqueKey("step");
    const { name, ...payload } = stepPayload(key);
    void name;
    expect(await issuesOf({ steps: [payload] })).toEqual([
      { kind: "step", key, path: "/name", code: "STEP_INVALID" },
    ]);
  });

  concurrentTest("a pipeline without a start", async () => {
    const key = uniqueKey("flow");
    const { start, ...document } = pipelineOver(
      key,
      fixture.planStepKey,
    ).document;
    void start;
    expect(await issuesOf({ pipelines: [{ key, document }] })).toEqual([
      {
        kind: "pipeline",
        key,
        path: "/document/start",
        code: "PIPELINE_DOCUMENT_INVALID",
      },
    ]);
  });

  concurrentTest("an automation of the wrong kind", async () => {
    const key = uniqueKey("auto");
    const document = asJson({
      ...startOnLabel(key, "bug", fixture.pipelineKey),
      kind: "pipeline",
    });
    expect(await issuesOf({ automations: [{ key, document }] })).toEqual([
      {
        kind: "automation",
        key,
        path: "/document/kind",
        code: "AUTOMATION_DOCUMENT_INVALID",
      },
    ]);
  });

  concurrentTest(
    "a pipeline using a step added in the same batch is valid, and an automation using that pipeline",
    async () => {
      const stepKey = uniqueKey("triage");
      const pipelineKey = uniqueKey("triage-flow");
      const automationKey = uniqueKey("auto");
      expect(
        await validate({
          steps: [stepPayload(stepKey)],
          pipelines: [pipelineOver(pipelineKey, stepKey)],
          automations: [
            {
              key: automationKey,
              document: asJson(startOnLabel(automationKey, "bug", pipelineKey)),
            },
          ],
        }),
      ).toEqual({ valid: true, issues: [] });
    },
  );

  concurrentTest(
    "a pipeline naming a step neither stored nor in the batch",
    async () => {
      const pipelineKey = uniqueKey("flow");
      expect(
        await issuesOf({
          pipelines: [pipelineOver(pipelineKey, uniqueKey("missing"))],
        }),
      ).toEqual([
        {
          kind: "pipeline",
          key: pipelineKey,
          path: "/document/nodes/only/step",
          code: "PIPELINE_DOCUMENT_INVALID",
        },
      ]);
    },
  );

  concurrentTest(
    "a step that names a concurrency group the batch defines",
    async () => {
      const group = uniqueKey("lane");
      const stepKey = uniqueKey("step");
      const step = { ...stepPayload(stepKey), concurrencyGroups: [group] };
      expect(await issuesOf({ steps: [step] })).toEqual([
        {
          kind: "step",
          key: stepKey,
          path: "",
          code: "CONCURRENCY_GROUP_NOT_FOUND",
        },
      ]);
      expect(
        await validate({
          steps: [step],
          concurrencyGroups: [{ key: group, content: { max: 1, waiting: 0 } }],
        }),
      ).toEqual({ valid: true, issues: [] });
    },
  );

  concurrentTest(
    "a stored definition the batch replaces is ignored",
    async () => {
      const pipeline = pipelineOver(uniqueKey("flow"), fixture.researchStepKey);
      expect(await issuesOf({ pipelines: [pipeline] })).toEqual([
        {
          kind: "pipeline",
          key: pipeline.key,
          path: "/document/start/args/question",
          code: "PIPELINE_DOCUMENT_INVALID",
        },
      ]);

      expect(
        await validate({
          steps: [stepPayload(fixture.researchStepKey)],
          pipelines: [pipeline],
        }),
      ).toEqual({ valid: true, issues: [] });
    },
  );

  concurrentTest("a malformed envelope is a 422", async () => {
    const response = await request({
      pipelines: [
        { key: "flow" } as unknown as { key: string; document: AnyJsonObject },
      ],
    });
    expect(response.status).toBe(422);
  });
});

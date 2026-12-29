import { describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { z } from "zod";
import {
  findUnresolvedRefs,
  fixSpec,
  type OpenApiSpec,
} from "../../../../scripts/openapi_generate/fix-spec";
import { createOpenApiPlugin } from "./openapi";

interface TestCondition {
  all?: TestCondition[];
  path?: string;
}

const testConditionSchema: z.ZodType<TestCondition> = z
  .lazy(() =>
    z.strictObject({
      all: z.array(testConditionSchema).optional(),
      path: z.string().optional(),
    }),
  )
  .meta({ id: "OpenApiTestCondition", description: "A test condition." });

const testRuleSchema = z
  .strictObject({
    when: testConditionSchema,
    priority: z.number().default(0),
  })
  .meta({ id: "OpenApiTestRule" });

const fetchFixedSpec = async (app: {
  handle: (request: Request) => Promise<Response>;
}) => {
  const response = await app.handle(
    new Request("http://localhost/openapi/json"),
  );
  return fixSpec((await response.json()) as OpenApiSpec);
};

interface JsonContent {
  content: { "application/json": { schema: Record<string, unknown> } };
}

interface FixedSpec {
  paths: Record<
    string,
    Record<
      string,
      { requestBody: JsonContent; responses: Record<string, JsonContent> }
    >
  >;
  components: { schemas: Record<string, unknown> };
}

describe("the OpenAPI plugin with fixSpec", () => {
  test("emits recursive and registered zod schemas as named components", async () => {
    const app = new Elysia().use(createOpenApiPlugin()).post(
      "/rules",
      {
        body: z.strictObject({
          rules: z.array(testRuleSchema),
          extra: z.json(),
        }),
        response: { 200: z.strictObject({ rule: testRuleSchema }) },
      },
      ({ body }) => ({ rule: body.rules[0] ?? { when: {}, priority: 0 } }),
    );

    const spec = await fetchFixedSpec(app);
    const { paths, components } = spec as unknown as FixedSpec;
    const operation = paths["/rules"]?.["post"];
    const schemas = components.schemas;

    expect(JSON.stringify(spec)).not.toContain('"$defs"');
    expect(findUnresolvedRefs(spec)).toEqual([]);
    expect(schemas["OpenApiTestCondition"]).toMatchObject({
      description: "A test condition.",
      properties: {
        all: { items: { $ref: "#/components/schemas/OpenApiTestCondition" } },
      },
    });
    expect(schemas["OpenApiTestRule"]).toMatchObject({
      properties: {
        when: { $ref: "#/components/schemas/OpenApiTestCondition" },
      },
      required: ["when"],
    });
    expect(schemas["OpenApiTestRuleOutput"]).toMatchObject({
      required: ["when", "priority"],
    });
    expect(
      operation?.requestBody.content["application/json"].schema["properties"],
    ).toEqual({
      rules: {
        type: "array",
        items: { $ref: "#/components/schemas/OpenApiTestRule" },
      },
      extra: {},
    });
    expect(
      operation?.responses["200"]?.content["application/json"].schema[
        "properties"
      ],
    ).toEqual({ rule: { $ref: "#/components/schemas/OpenApiTestRuleOutput" } });
  });

  test("rejects a route whose top-level body schema has its own id", async () => {
    const app = new Elysia()
      .use(createOpenApiPlugin())
      .post("/rule", { body: testRuleSchema }, () => null);

    await expect(fetchFixedSpec(app)).rejects.toThrow(/"OpenApiTestRule"/);
  });
});

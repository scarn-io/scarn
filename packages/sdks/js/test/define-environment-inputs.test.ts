import { describe, expect, expectTypeOf, test } from "bun:test";
import { z } from "zod";
import {
  Env,
  Runtime,
  assertStringInputs,
  defineEnvironment,
  environmentContentSchema,
} from "../src/definitions/environments";
import { codeStep, defineStep, toStepSpec } from "../src/definitions/steps";
import {
  environmentRefReadSchema,
  environmentRefSchema,
  storedEnvironmentContentSchema,
} from "../src/environment";

const browser = defineEnvironment({
  name: "browser",
  runtime: Runtime.image("mcr.microsoft.com/playwright:v1.50.0"),
  inputs: z.object({
    appUrl: z.url().describe("Where the app under test is served"),
    locale: z.enum(["en-US", "en-GB", "de-DE"]).default("en-US"),
  }),
  vars: ({ inputs }) => ({
    APP_URL: inputs.appUrl,
    LOCALE: inputs.locale,
    TEST_PASSWORD: Env.secret("E2E_PASSWORD"),
  }),
});

const optionalOnly = defineEnvironment({
  name: "optional-only",
  inputs: z.object({
    region: z.string().optional(),
    tier: z.enum(["free", "pro"]).default("free"),
  }),
  vars: ({ inputs }) => ({ REGION: inputs.region, TIER: inputs.tier }),
});

describe("assertStringInputs", () => {
  test.each<[string, z.ZodType]>([
    ["z.string()", z.string()],
    ["z.url()", z.url()],
    ["z.email()", z.email()],
    [".regex()", z.string().regex(/^v\d+$/)],
    [".min()", z.string().min(3)],
    ["z.enum", z.enum(["a", "b"])],
    ["a string z.literal", z.literal("fixed")],
    [".optional()", z.string().optional()],
    [".default()", z.string().default("x")],
    [".describe()", z.string().describe("about it")],
    ["stacked wrappers", z.url().describe("u").optional()],
  ])("accepts %s", (_label, field) => {
    const json = assertStringInputs(z.object({ value: field }));
    expect(json.type).toBe("object");
    expect(json.additionalProperties).toBe(false);
    expect(json.properties?.["value"]).toMatchObject({ type: "string" });
    expect("$schema" in json).toBe(false);
  });

  test.each<[string, z.ZodType, string]>([
    ["a number", z.number(), 'input "value" is a z.number()'],
    ["a boolean", z.boolean(), 'input "value" is a z.boolean()'],
    [
      "a nested object",
      z.object({ a: z.string() }),
      'input "value" is a z.object()',
    ],
    ["an array", z.array(z.string()), 'input "value" is a z.array()'],
    [
      "a transform",
      z.string().transform((value) => value.trim()),
      'input "value" is a transform',
    ],
    [
      "a refinement",
      z.string().refine((value) => value.length > 0),
      'input "value" has a refinement',
    ],
    ["a nullable", z.string().nullable(), 'input "value" is a z.nullable()'],
    [
      "a numeric literal",
      z.literal(1),
      'input "value" is a non-string literal',
    ],
  ])("rejects %s, naming the field", (_label, field, message) => {
    expect(() => assertStringInputs(z.object({ value: field }), "Env")).toThrow(
      `Env ${message}`,
    );
  });

  test("rejects a secret-looking name", () => {
    expect(() =>
      assertStringInputs(z.object({ apiToken: z.string() }), "Env"),
    ).toThrow('Env input "apiToken": looks like a secret');
  });

  test("rejects a non-object schema", () => {
    expect(() => assertStringInputs(z.string(), "Env")).toThrow(
      "Env: inputs must be a z.object",
    );
  });

  test("a field with a default isn't required in the stored schema", () => {
    const json = assertStringInputs(
      z.object({ a: z.string(), b: z.string().default("x") }),
    );
    expect(json.required).toEqual(["a"]);
    expect(json.properties?.["b"]).toMatchObject({ default: "x" });
  });
});

describe("defineEnvironment with inputs", () => {
  test("vars function yields {{inputs.X}} tokens and the content carries the schema", () => {
    expect(browser.content.vars).toEqual([
      expect.objectContaining({ name: "APP_URL", value: "{{inputs.appUrl}}" }),
      expect.objectContaining({ name: "LOCALE", value: "{{inputs.locale}}" }),
      expect.objectContaining({ name: "TEST_PASSWORD", source: "secret" }),
    ]);
    expect(browser.content.inputsSchemaJson).toEqual({
      type: "object",
      properties: {
        appUrl: {
          type: "string",
          format: "uri",
          description: "Where the app under test is served",
        },
        locale: {
          type: "string",
          enum: ["en-US", "en-GB", "de-DE"],
          default: "en-US",
        },
      },
      required: ["appUrl"],
      additionalProperties: false,
    });
    expect(environmentContentSchema.parse(browser.content)).toEqual(
      browser.content,
    );
  });

  test("the vars proxy is typed from the inputs schema", () => {
    defineEnvironment({
      name: "typed",
      inputs: z.object({ appUrl: z.string() }),
      vars: ({ inputs }) => {
        // @ts-expect-error not a declared input
        void inputs.notAnInput;
        return { APP_URL: inputs.appUrl };
      },
    });
  });

  test("an {{inputs.X}} token naming no input is rejected", () => {
    expect(() =>
      defineEnvironment({
        name: "bad",
        inputs: z.object({ appUrl: z.string() }),
        vars: { APP_URL: "{{inputs.appURL}}" },
      }),
    ).toThrow(
      'Environment "bad": vars: env "APP_URL": {{inputs.appURL}} names no input; declared inputs: appUrl',
    );
  });

  test("an {{inputs.X}} token without inputs is rejected", () => {
    expect(() =>
      defineEnvironment({ name: "bad", vars: { A: "{{inputs.x}}" } }),
    ).toThrow("{{inputs.x}} names no input; declared inputs: none");
  });

  test("{{input.…}} tokens are still rejected in vars", () => {
    expect(() =>
      defineEnvironment({
        name: "tok",
        inputs: z.object({ appUrl: z.string() }),
        vars: { TICKET: "{{input.ticket}}" },
      }),
    ).toThrow(
      'Environment "tok" env "TICKET": an environment is shared across steps with different inputs, so it cannot use {{input.…}} tokens',
    );
  });

  test("a bad inputs field fails defineEnvironment, naming the environment", () => {
    expect(() =>
      defineEnvironment({
        name: "bad",
        inputs: z.object({ port: z.number() }),
      }),
    ).toThrow('Environment "bad" input "port" is a z.number()');
  });

  test("the function form of vars needs inputs", () => {
    expect(() =>
      defineEnvironment({
        name: "fn",
        // @ts-expect-error an environment without inputs takes a vars record
        vars: () => ({ A: "1" }),
      }),
    ).toThrow('Environment "fn": vars must be a record');
  });

  test("the content write schema rejects a non-string inputs schema", () => {
    const result = environmentContentSchema.safeParse({
      inputsSchemaJson: {
        type: "object",
        properties: { port: { type: "number" } },
      },
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({
      path: ["inputsSchemaJson", "properties", "port"],
      message: 'input "port" must have type "string"',
    });
  });

  test("the stored content schema keeps inputsSchemaJson", () => {
    expect(
      storedEnvironmentContentSchema.parse(browser.content).inputsSchemaJson,
    ).toEqual(browser.content.inputsSchemaJson);
  });
});

describe("binding inputs with handle.with()", () => {
  test("literal values are parsed now", () => {
    const bound = browser.with({ appUrl: "https://staging.example.com" });
    expect(bound.bindings).toEqual({ appUrl: "https://staging.example.com" });
    expect(() => browser.with({ appUrl: "nope" })).toThrow(
      'Environment "browser".with(): input "appUrl" "nope" is invalid',
    );
    expect(() =>
      // @ts-expect-error not one of the enum's values
      browser.with({ appUrl: "https://x.example", locale: "fr-FR" }),
    ).toThrow('input "locale" "fr-FR" is invalid');
  });

  test("an unknown key and a missing required input throw", () => {
    expect(() =>
      // @ts-expect-error unknown input
      browser.with({ appUrl: "https://x.example", other: "1" }),
    ).toThrow('Environment "browser".with(): unknown input "other"');
    expect(() =>
      // @ts-expect-error appUrl is required
      browser.with({ locale: "en-GB" }),
    ).toThrow('input "appUrl" is required and not bound');
  });

  test("the function form compiles step input references to {{input.…}} templates", () => {
    const step = defineStep({
      key: "smoke-test",
      name: "Smoke test",
      input: z.object({ previewUrl: z.url() }),
      environment: browser.with(({ input }) => ({
        appUrl: input.previewUrl,
      })),
      agentPrompt: ({ env }) => `Open ${env.APP_URL}`,
    });
    expect(toStepSpec(step).environment).toEqual({
      kind: "named",
      name: "browser",
      inputs: { appUrl: "{{input.previewUrl}}" },
    });
    const compiled = {
      kind: "named",
      name: "browser",
      inputs: { appUrl: "{{input.previewUrl}}" },
    } as const;
    expect(environmentRefSchema.parse(step.environment)).toEqual(compiled);
    expect(environmentRefReadSchema.parse(step.environment)).toEqual(compiled);
  });

  test("a template naming a field the step's input lacks is rejected", () => {
    expect(() =>
      defineStep({
        key: "smoke-test",
        name: "Smoke test",
        input: z.object({ previewUrl: z.url() }),
        environment: browser.with(({ input }) => ({ appUrl: input.typo })),
        agentPrompt: "go",
      }),
    ).toThrow(
      'Step "smoke-test" environment "browser": input "appUrl" uses {{input.typo}}, but the step\'s input has no field "typo"; fields: previewUrl.',
    );
  });

  test("a template is not parsed at define time; other token roots are rejected", () => {
    expect(browser.with({ appUrl: "{{input.previewUrl}}" }).bindings).toEqual({
      appUrl: "{{input.previewUrl}}",
    });
    expect(() => browser.with({ appUrl: "{{env.APP_URL}}" })).toThrow(
      'input "appUrl" uses {{env.APP_URL}}',
    );
  });

  test("the compiled environment carries bindings without defaults", () => {
    const step = defineStep({
      key: "s",
      name: "S",
      environment: browser.with({ appUrl: "https://staging.example.com" }),
      agentPrompt: "go",
    });
    expect(step.environment).toEqual({
      kind: "named",
      name: "browser",
      inputs: { appUrl: "https://staging.example.com" },
    });
  });

  test("code steps accept a bound environment", () => {
    const env = defineEnvironment({
      name: "svc",
      runtime: Runtime.managed.bun1(),
      inputs: z.object({ target: z.string() }),
      vars: ({ inputs }) => ({ TARGET: inputs.target }),
    });
    const step = codeStep({
      key: "c",
      name: "C",
      inputSchema: z.object({ target: z.string() }),
      environment: env.with(({ input }) => ({ target: input.target })),
      fn: () => ({}),
    });
    expect(step.environment).toEqual({
      kind: "named",
      name: "svc",
      inputs: { target: "{{input.target}}" },
    });
  });
});

describe("a handle passed without bindings", () => {
  test("is a type error and a define-time error when an input is required", () => {
    expect(() =>
      defineStep({
        key: "s",
        name: "S",
        // @ts-expect-error appUrl is required, so bind it with browser.with()
        environment: browser,
        agentPrompt: "go",
      }),
    ).toThrow(
      'Step "s" environment "browser": input "appUrl" is required; bind it with browser.with({ … }).',
    );
  });

  test("is allowed when every input is optional or defaulted", () => {
    const step = defineStep({
      key: "s",
      name: "S",
      environment: optionalOnly,
      agentPrompt: ({ env }) => env.TIER,
    });
    expect(step.environment).toEqual({ kind: "named", name: "optional-only" });
    expect(
      defineStep({
        key: "t",
        name: "T",
        environment: optionalOnly.with({}),
        agentPrompt: "go",
      }).environment,
    ).toEqual({ kind: "named", name: "optional-only" });
  });

  test("bound handles keep the prompt env typed from vars", () => {
    defineStep({
      key: "s",
      name: "S",
      environment: browser.with({ appUrl: "https://x.example" }),
      agentPrompt: ({ env }) => {
        expectTypeOf(env.APP_URL).toEqualTypeOf<string>();
        // @ts-expect-error project secrets are dropped from the prompt env
        void env.TEST_PASSWORD;
        return "go";
      },
    });
  });
});

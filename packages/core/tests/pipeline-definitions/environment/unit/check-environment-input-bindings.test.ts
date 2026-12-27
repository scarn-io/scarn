import { describe, expect } from "bun:test";
import {
  checkEnvironmentInputBindings,
  environmentInputBindingsError,
} from "@/pipeline-definitions/environment/domain/check-environment-input-bindings";
import { environmentFitsStep } from "@/tasks/task/domain/environment-fits-step";
import { concurrentTest } from "tests/utils";

const inputsSchemaJson = {
  type: "object",
  properties: {
    appUrl: { type: "string", format: "uri" },
    locale: { type: "string", enum: ["en", "fr"], default: "en" },
    branch: { type: "string", pattern: "^feat/" },
    token: { type: "string", minLength: 3 },
  },
  required: ["appUrl", "locale"],
  additionalProperties: false,
};

const stepInputSchemaJson = {
  type: "object",
  properties: { previewUrl: { type: "string" } },
};

const check = (bindings: Record<string, string> | undefined) =>
  checkEnvironmentInputBindings(
    inputsSchemaJson,
    bindings,
    stepInputSchemaJson,
  );

describe("checkEnvironmentInputBindings", () => {
  concurrentTest("accepts bound literals that fit", () => {
    expect(
      check({
        appUrl: "https://preview.example.com",
        locale: "fr",
        branch: "feat/x",
        token: "abcd",
      }),
    ).toEqual([]);
  });

  concurrentTest(
    "an unbound required input with a default is fine; one without is missing",
    () => {
      expect(check({})).toEqual([
        {
          code: "ENVIRONMENT_INPUT_MISSING",
          input: "appUrl",
          rule: "required",
          message: 'input "appUrl" is required but not bound',
        },
      ]);
      expect(check(undefined).map((problem) => problem.input)).toEqual([
        "appUrl",
      ]);
    },
  );

  concurrentTest("an undeclared key is unknown", () => {
    expect(
      check({ appUrl: "https://a.example", region: "eu" }).map(
        ({ code, input }) => ({ code, input }),
      ),
    ).toEqual([{ code: "ENVIRONMENT_INPUT_UNKNOWN", input: "region" }]);
  });

  concurrentTest.each([
    ["appUrl", "not a url", 'format "uri"'],
    ["locale", "de", 'enum ("en", "fr")'],
    ["branch", "main", "pattern ^feat/"],
    ["token", "ab", "minLength 3"],
  ])("a literal %s of %p fails %s", (input, value, rule) => {
    const bindings: Record<string, string> = {
      appUrl: "https://a.example",
      [input]: value,
    };
    expect(check(bindings)).toEqual([
      {
        code: "ENVIRONMENT_INPUT_INVALID",
        input,
        rule,
        message: `input "${input}" value ${JSON.stringify(value)} fails ${rule}`,
      },
    ]);
  });

  concurrentTest("a template value skips the literal check", () => {
    expect(
      check({ appUrl: "{{input.previewUrl}}", locale: "{{input.previewUrl}}" }),
    ).toEqual([]);
  });

  concurrentTest(
    "a template naming no field of the step's input is invalid",
    () => {
      expect(check({ appUrl: "{{input.missingUrl}}" })).toEqual([
        {
          code: "ENVIRONMENT_INPUT_INVALID",
          input: "appUrl",
          rule: "step input field",
          message:
            'input "appUrl" uses {{input.missingUrl}}, but the step\'s input has no field "missingUrl"; fields: previewUrl',
        },
      ]);
    },
  );

  concurrentTest(
    "without the step's input schema, templates aren't checked",
    () => {
      expect(
        checkEnvironmentInputBindings(inputsSchemaJson, {
          appUrl: "{{input.missingUrl}}",
        }),
      ).toEqual([]);
    },
  );

  concurrentTest("an environment without inputs accepts no bindings", () => {
    expect(checkEnvironmentInputBindings(undefined, undefined)).toEqual([]);
    expect(
      checkEnvironmentInputBindings(undefined, { appUrl: "x" }).map(
        (problem) => problem.code,
      ),
    ).toEqual(["ENVIRONMENT_INPUT_UNKNOWN"]);
  });
});

describe("environmentInputBindingsError", () => {
  concurrentTest(
    "is a 422 with the first problem's code, naming each input",
    () => {
      const error = environmentInputBindingsError(
        "browser",
        check({ appUrl: "nope", locale: "de" }),
      );
      expect(error?.status).toBe(422);
      expect(error?.code).toBe("ENVIRONMENT_INPUT_INVALID");
      expect(error?.message).toContain('Environment "browser"');
      expect(error?.message).toContain(
        'input "appUrl" value "nope" fails format "uri"',
      );
      expect(error?.message).toContain('input "locale" value "de" fails enum');
      expect(error?.meta).toMatchObject({
        name: "browser",
        input: "appUrl",
        rule: 'format "uri"',
      });
    },
  );

  concurrentTest("is null without problems", () => {
    expect(environmentInputBindingsError("browser", [])).toBeNull();
  });
});

describe("environmentFitsStep with input bindings", () => {
  concurrentTest(
    "rejects a pinned version whose new required input the step doesn't bind",
    () => {
      const error = environmentFitsStep({
        name: "browser",
        content: { inputsSchemaJson },
        stepKind: "agent",
        stepConfig: null,
        bindings: { locale: "en" },
      });
      expect(error?.code).toBe("ENVIRONMENT_INPUT_MISSING");
      expect(error?.message).toContain('input "appUrl" is required');
    },
  );

  concurrentTest("accepts bindings that fit", () => {
    expect(
      environmentFitsStep({
        name: "browser",
        content: { inputsSchemaJson },
        stepKind: "agent",
        stepConfig: null,
        bindings: { appUrl: "{{input.previewUrl}}" },
      }),
    ).toBeNull();
  });
});

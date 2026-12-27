import { describe, expect, test } from "bun:test";
import type { ResolvedEnvironmentRefInput } from "@scarn/sdk/environment";
import type { EnvVarSpec } from "@scarn/sdk/env-vars";
import {
  ENVIRONMENT_INPUT_INVALID,
  ENVIRONMENT_INPUT_MISSING,
  EnvironmentInputError,
  applyEnvironmentInputs,
  dryRunEnvironmentInputVars,
  renderEnvironmentInputTokens,
} from "../../../../src/work/task-run/application/resolve-environment-inputs";
import {
  environmentRefVars,
  renderBaseBranch,
} from "../../../../src/work/task-run/application/render-base-branch";
import { resolveStepEnv } from "../../../../src/work/task-run/application/resolve-step-env";
import { buildTaskRunFailurePayload } from "../../../../src/work/task-run/application/build-task-run-failure-payload";

const inputsSchemaJson = {
  type: "object",
  properties: {
    appUrl: { type: "string", format: "uri" },
    locale: { type: "string", enum: ["en-US", "en-GB"], default: "en-US" },
    team: { type: "string", minLength: 2 },
  },
  required: ["appUrl", "locale"],
  additionalProperties: false,
};

const vars: EnvVarSpec[] = [
  {
    name: "APP_URL",
    source: "value",
    value: "{{inputs.appUrl}}",
    secret: false,
    applies: "agent",
  },
  {
    name: "LOCALE",
    source: "value",
    value: "{{ inputs.locale }}",
    secret: false,
    applies: "agent",
  },
  {
    name: "BRANCH",
    source: "value",
    value: "env/{{inputs.locale}}-{{input.ticket}}",
    secret: false,
    applies: "agent",
  },
];

function staging(
  inputs?: Record<string, string>,
): Extract<ResolvedEnvironmentRefInput, { content: unknown }> {
  return {
    kind: "named",
    name: "staging",
    version: 4,
    content: { vars, inputsSchemaJson },
    ...(inputs === undefined ? {} : { inputs }),
  };
}

function apply(
  inputs: Record<string, string> | undefined,
  inputJson: Record<string, string>,
) {
  return applyEnvironmentInputs({
    environment: staging(inputs),
    vars,
    inputJson,
  });
}

function inputError(run: () => unknown): EnvironmentInputError {
  try {
    run();
  } catch (error) {
    if (error instanceof EnvironmentInputError) return error;
    throw error;
  }
  throw new Error("expected an EnvironmentInputError");
}

describe("applyEnvironmentInputs", () => {
  test("a literal binding renders into the vars", () => {
    const applied = apply(
      { appUrl: "https://staging.example.com", locale: "en-GB" },
      { ticket: "42" },
    );
    expect(applied.inputs).toEqual({
      appUrl: "https://staging.example.com",
      locale: "en-GB",
    });
    expect(
      applied.vars.map((entry) => [
        entry.name,
        entry.source === "value" ? entry.value : null,
      ]),
    ).toEqual([
      ["APP_URL", "https://staging.example.com"],
      ["LOCALE", "en-GB"],
      ["BRANCH", "env/en-GB-{{input.ticket}}"],
    ]);
  });

  test("a template binding renders against the step's input", () => {
    const applied = apply(
      { appUrl: "https://{{input.host}}/app", locale: "en-US" },
      { host: "pr-7.example.com" },
    );
    expect(applied.inputs?.["appUrl"]).toBe("https://pr-7.example.com/app");
  });

  test("an unbound input takes the schema's default", () => {
    const applied = apply({ appUrl: "https://example.com" }, {});
    expect(applied.inputs).toEqual({
      appUrl: "https://example.com",
      locale: "en-US",
    });
  });

  test("{{inputs.X}} and {{input.…}} in one var both render in resolveStepEnv", () => {
    const applied = apply({ appUrl: "https://example.com" }, { ticket: "42" });
    const resolved = resolveStepEnv({
      envVars: applied.vars,
      inputJson: { ticket: "42" },
      workerEnv: {},
    });
    expect(resolved.stepEnv).toEqual({
      APP_URL: "https://example.com",
      LOCALE: "en-US",
      BRANCH: "env/en-US-42",
    });
  });

  test("a missing required input fails with ENVIRONMENT_INPUT_MISSING", () => {
    const error = inputError(() => apply({ locale: "en-GB" }, {}));
    expect(error.code).toBe(ENVIRONMENT_INPUT_MISSING);
    expect(error.problems).toEqual([
      { code: ENVIRONMENT_INPUT_MISSING, input: "appUrl", rule: "required" },
    ]);
    expect(error.message).toContain("staging v4");
    expect(error.message).toContain('input "appUrl" is required');
  });

  test("a rendered template that fails format uri names the field, value and rule", () => {
    const error = inputError(() =>
      apply({ appUrl: "{{input.host}}" }, { host: "not a url" }),
    );
    expect(error.code).toBe(ENVIRONMENT_INPUT_INVALID);
    expect(error.problems).toEqual([
      {
        code: ENVIRONMENT_INPUT_INVALID,
        input: "appUrl",
        value: "not a url",
        rule: 'format "uri"',
      },
    ]);
    expect(error.message).toContain(
      'input "appUrl" value "not a url" fails format "uri"',
    );
    expect(buildTaskRunFailurePayload(error).errorJson).toMatchObject({
      name: "Scarn.EnvironmentInputInvalid",
      code: ENVIRONMENT_INPUT_INVALID,
      cause: { problems: error.problems },
    });
  });

  test("an enum mismatch lists the allowed values", () => {
    const error = inputError(() =>
      apply(
        { appUrl: "https://example.com", locale: "{{input.locale}}" },
        { locale: "fr-FR" },
      ),
    );
    expect(error.problems).toEqual([
      {
        code: ENVIRONMENT_INPUT_INVALID,
        input: "locale",
        value: "fr-FR",
        rule: 'enum ("en-US", "en-GB")',
      },
    ]);
  });

  test("inline environments pass through untouched", () => {
    const applied = applyEnvironmentInputs({
      environment: { kind: "inline", envJson: vars },
      vars,
      inputJson: {},
    });
    expect(applied).toEqual({ vars, inputs: null });
  });
});

describe("baseBranch with an input-derived env var", () => {
  test("a claimed run renders {{env.X}} from the rendered input", () => {
    const applied = apply(
      { appUrl: "https://example.com", locale: "{{input.locale}}" },
      { locale: "en-GB", ticket: "9" },
    );
    expect(
      renderBaseBranch("release/{{env.LOCALE}}", {
        inputJson: { locale: "en-GB", ticket: "9" },
        envVars: applied.vars,
        workerEnv: {},
      }),
    ).toBe("release/en-GB");
  });

  test("a dry run renders literal and default inputs, and keeps template ones", () => {
    const environment = staging({ appUrl: "{{input.url}}" });
    const rendered = environmentRefVars(environment);
    expect(rendered.find((entry) => entry.name === "LOCALE")).toMatchObject({
      value: "en-US",
    });
    expect(rendered.find((entry) => entry.name === "APP_URL")).toMatchObject({
      value: "{{inputs.appUrl}}",
    });
    expect(dryRunEnvironmentInputVars(environment, vars)).toEqual(
      rendered as EnvVarSpec[],
    );
  });
});

describe("renderEnvironmentInputTokens", () => {
  test("leaves other roots alone and renders unknown inputs empty", () => {
    expect(
      renderEnvironmentInputTokens(
        "{{inputs.a}}|{{env.B}}|{{input.c}}|{{inputs.missing}}",
        { a: "1" },
      ),
    ).toBe("1|{{env.B}}|{{input.c}}|");
  });
});

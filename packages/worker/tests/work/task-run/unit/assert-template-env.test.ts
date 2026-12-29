import { describe, expect, test } from "bun:test";
import type { EnvVarSpec } from "@scarn/shared-core/environment";
import {
  TemplateEnvUndeclaredError,
  assertTemplateEnvProvided,
  environmentLabel,
  missingTemplateEnvNames,
} from "../../../../src/work/task-run/application/assert-template-env";
import { MissingStepEnvError } from "../../../../src/work/task-run/application/resolve-step-env";

const value = (name: string): EnvVarSpec => ({
  name,
  source: "value",
  value: "x",
  secret: false,
  applies: "agent",
});

const optional = (name: string): EnvVarSpec => ({
  name,
  source: "inherit",
  from: name,
  optional: true,
  secret: false,
  applies: "agent",
});

const secret = (name: string): EnvVarSpec => ({
  name,
  source: "secret",
  secretName: name,
  applies: "agent",
});

describe("missingTemplateEnvNames", () => {
  test("a var the environment provides is fine", () => {
    expect(
      missingTemplateEnvNames("Open {{env.APP_URL}}", [value("APP_URL")], {
        APP_URL: "x",
      }),
    ).toEqual([]);
  });

  test("an undeclared var is missing, once, in order", () => {
    expect(
      missingTemplateEnvNames(
        "{{env.B}} {{ env.A }} {{env.B}} {{input.x}} {{env.OK}}",
        [value("OK")],
        { OK: "x" },
      ),
    ).toEqual(["B", "A"]);
  });

  test("a secret var is missing: prompts and args never get secrets", () => {
    expect(missingTemplateEnvNames("{{env.TOKEN}}", [secret("TOKEN")], {})).toEqual(
      ["TOKEN"],
    );
  });

  test("an optional var the worker doesn't set is declared, so it's fine", () => {
    expect(missingTemplateEnvNames("{{env.LOCALE}}", [optional("LOCALE")], {})).toEqual(
      [],
    );
  });

  test("a var only an MCP server declares counts when it resolved", () => {
    expect(missingTemplateEnvNames("{{env.SPACE}}", [], { SPACE: "eng" })).toEqual(
      [],
    );
  });

  test("walks args JSON and ignores non-env tokens", () => {
    expect(
      missingTemplateEnvNames(
        { q: "{{env.A}}", list: ["{{env.B}}", 3, null], nested: { x: "{{env.A.b}}" } },
        [],
        {},
      ),
    ).toEqual(["A", "B"]);
  });
});

describe("assertTemplateEnvProvided", () => {
  test("names the tokens and the environment", () => {
    const run = () => {
      assertTemplateEnvProvided({
        template: "Open {{env.APP_URL}} in {{env.LOCALE}}",
        envVars: [value("OTHER")],
        promptEnv: { OTHER: "x" },
        where: "prompt",
        environmentLabel: "environment staging",
      });
    };
    expect(run).toThrow(TemplateEnvUndeclaredError);
    expect(run).toThrow(
      "The step's prompt read {{env.APP_URL}}, {{env.LOCALE}}, which environment staging does not declare as a non-secret var.",
    );
  });

  test("is a MissingStepEnvError, so the run fails as SCARN_ENVIRONMENT_UNRESOLVED", () => {
    let error: unknown;
    try {
      assertTemplateEnvProvided({
        template: { q: "{{env.SPACE}}" },
        envVars: [],
        promptEnv: {},
        where: "MCP tool args",
      });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(MissingStepEnvError);
    expect((error as MissingStepEnvError).missing).toEqual(["SPACE"]);
    expect((error as Error).message).toContain(
      "The step's MCP tool args read {{env.SPACE}}, which the environment the Task runs in",
    );
  });
});

describe("environmentLabel", () => {
  test("names a named environment only", () => {
    expect(environmentLabel({ source: "named", name: "staging" })).toBe(
      "environment staging",
    );
    expect(environmentLabel({ source: "inline" })).toBeUndefined();
    expect(environmentLabel({ source: "repo-default" })).toBeUndefined();
  });
});

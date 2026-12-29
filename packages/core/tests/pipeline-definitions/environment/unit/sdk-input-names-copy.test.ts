import { describe, expect, test } from "bun:test";
import * as sdkCopy from "../../../../../sdks/js/src/environments/environment-input-names";
import * as original from "@/pipeline-definitions/environment/contracts/environment-inputs-schema";

/**
 * The SDK keeps an internal copy of the environment input rules
 * (`environments/environment-input-names.ts`); it runs here next to core's
 * original on the same cases.
 */
describe("SDK environment input names copy", () => {
  test("the name pattern matches", () => {
    expect(sdkCopy.ENVIRONMENT_INPUT_NAME_PATTERN.source).toBe(
      original.ENVIRONMENT_INPUT_NAME_PATTERN.source,
    );
  });

  test.each(["appUrl", "_x", "1bad", "a-b", "", "apiToken", "DB_PASSWORD"])(
    "environmentInputNameProblem agrees on %p",
    (name) => {
      expect(sdkCopy.environmentInputNameProblem(name)).toBe(
        original.environmentInputNameProblem(name),
      );
    },
  );

  test.each([
    [null],
    ["x"],
    [[]],
    [{}],
    [{ properties: [] }],
    [{ properties: { a: {}, b: {} }, required: ["a", 1] }],
    [{ type: "object", properties: { a: { type: "string" } }, required: "a" }],
  ])("schema name helpers agree on %j", (schema) => {
    expect(sdkCopy.environmentInputNames(schema)).toEqual(
      original.environmentInputNames(schema),
    );
    expect(sdkCopy.requiredEnvironmentInputNames(schema)).toEqual(
      original.requiredEnvironmentInputNames(schema),
    );
  });

  test.each([
    "plain",
    "{{inputs.a}}",
    "{{ inputs.a }} and {{input.b}}",
    "{{}}",
    "{{inputs.}}",
    "{{inputs.a.b}}",
  ])("token helpers agree on %p", (value) => {
    expect(sdkCopy.templateTokenPaths(value)).toEqual(
      original.templateTokenPaths(value),
    );
    expect(sdkCopy.environmentInputTokens(value)).toEqual(
      original.environmentInputTokens(value),
    );
  });
});

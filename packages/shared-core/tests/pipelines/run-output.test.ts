import { describe, expect, test } from "bun:test";
import { validateRunOutput } from "../../src/pipelines";

const outputSchema = {
  type: "object",
  properties: { reply: { type: "string" } },
  required: ["reply"],
  additionalProperties: false,
};

describe("validateRunOutput", () => {
  test.concurrent("accepts an output that fits", () => {
    expect(validateRunOutput({ reply: "hi" }, outputSchema)).toEqual([]);
  });

  test.concurrent("reports missing, extra and ill-typed fields", () => {
    expect(validateRunOutput({}, outputSchema)).toEqual([
      { name: "reply", message: 'Missing output field "reply" (string)' },
    ]);
    expect(validateRunOutput({ reply: 1, extra: true }, outputSchema)).toEqual([
      {
        name: "reply",
        message: '1 doesn\'t fit output field "reply" (string)',
      },
      { name: "extra", message: 'The output has no field "extra"' },
    ]);
  });
});

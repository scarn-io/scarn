import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { ScarnError } from "@scarn/sdk";
import { defineEnvironment, Runtime } from "@scarn/sdk/environments";
import {
  BrokenDevcontainerReferenceError,
  EnvironmentInvalidError,
  EnvironmentNotFoundError,
  resolvedEnvironmentContentSchema,
  resolvedEnvironmentRefSchema,
} from "../../src/environment";

describe("resolvedEnvironmentRefSchema", () => {
  const runtime = { kind: "image", ref: "ghcr.io/acme/tools:1" } as const;

  test("an inline environment reads an image runtime", () => {
    expect(
      resolvedEnvironmentRefSchema.parse({ kind: "inline", runtime }),
    ).toEqual({ kind: "inline", runtime });
  });

  test("a named environment's resolved content reads any ref string", () => {
    const content = { runtime: { kind: "image", ref: "Bad Ref" } } as const;
    const ref = { kind: "named", name: "tools", version: 1, content } as const;
    expect(resolvedEnvironmentRefSchema.parse(ref)).toEqual(ref);
  });

  test("the resolved content schema keeps inputsSchemaJson", () => {
    const browser = defineEnvironment({
      name: "browser",
      runtime: Runtime.image("mcr.microsoft.com/playwright:v1.50.0"),
      inputs: z.object({ appUrl: z.url() }),
      vars: ({ inputs }) => ({ APP_URL: inputs.appUrl }),
    });
    expect(
      resolvedEnvironmentContentSchema.parse(browser.content).inputsSchemaJson,
    ).toEqual(browser.content.inputsSchemaJson);
  });
});

describe("environment errors", () => {
  const errors: [string, Error][] = [
    ["EnvironmentNotFoundError", new EnvironmentNotFoundError("web")],
    ["EnvironmentInvalidError", new EnvironmentInvalidError(undefined, [])],
    [
      "BrokenDevcontainerReferenceError",
      new BrokenDevcontainerReferenceError("a.json"),
    ],
  ];

  for (const [name, error] of errors) {
    test(`${name} is a ScarnError with a string code and its own name`, () => {
      expect(error).toBeInstanceOf(ScarnError);
      expect(typeof (error as ScarnError).code).toBe("string");
      expect((error as ScarnError).code).not.toBe("");
      expect(error.name).toBe(name);
    });
  }
});

import { describe, expect, test } from "bun:test";
import { storedEnvironmentContentSchema } from "@/pipeline-definitions/environment/contracts/environment-content-stored";

describe("stored environment content schema", () => {
  test("content stored with a branch still reads, without it", () => {
    expect(storedEnvironmentContentSchema.parse({ branch: "develop" })).toEqual(
      {},
    );
  });

  test("reads an image runtime", () => {
    const runtime = { kind: "image", ref: "ghcr.io/acme/tools:1" } as const;
    expect(storedEnvironmentContentSchema.parse({ runtime })).toEqual({
      runtime,
    });
  });

  test("reads any ref string", () => {
    const stored = { runtime: { kind: "image", ref: "Bad Ref" } } as const;
    expect(storedEnvironmentContentSchema.parse(stored)).toEqual(stored);
  });

  test("keeps inputsSchemaJson", () => {
    const inputsSchemaJson = {
      type: "object",
      properties: { port: { type: "string" } },
      additionalProperties: false,
    };
    expect(
      storedEnvironmentContentSchema.parse({ inputsSchemaJson })
        .inputsSchemaJson,
    ).toEqual(inputsSchemaJson);
  });
});

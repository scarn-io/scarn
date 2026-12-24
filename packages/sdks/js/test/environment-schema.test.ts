import { describe, expect, test } from "bun:test";
import {
  environmentContentSchema,
  environmentNameSchema,
  environmentRefReadSchema,
  environmentRefSchema,
  environmentRuntimeReadSchema,
  environmentRuntimeSchema,
  resolvedEnvironmentRefSchema,
  storedEnvironmentContentSchema,
} from "../src/environment";

describe("environment name schema", () => {
  test.each(["a", "0", "frontend", "node-24", "a-"])(
    "accepts environment name %s",
    (name) => {
      expect(environmentNameSchema.safeParse(name).success).toBe(true);
    },
  );
  test.each(["", "Frontend", "-frontend", "../frontend", "a/b", "a_b", "a\n"])(
    "rejects environment name %j",
    (name) => {
      expect(environmentNameSchema.safeParse(name).success).toBe(false);
    },
  );
});

describe("environment branch", () => {
  const message = "environments have no branch; use the step's repo baseBranch";

  test("named environment content rejects a branch on write", () => {
    const parsed = environmentContentSchema.safeParse({ branch: "develop" });
    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([
      message,
    ]);
  });

  test("an inline environment rejects a branch on write", () => {
    const parsed = environmentRefSchema.safeParse({
      kind: "inline",
      branch: "develop",
    });
    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([
      message,
    ]);
  });

  test("stored content with a branch still reads, without it", () => {
    expect(storedEnvironmentContentSchema.parse({ branch: "develop" })).toEqual(
      {},
    );
  });
});

describe("image runtime", () => {
  const runtime = { kind: "image", ref: "ghcr.io/acme/tools:1" } as const;

  test.each([
    ["a runtime", () => environmentRuntimeSchema.safeParse(runtime)],
    [
      "named environment content",
      () => environmentContentSchema.safeParse({ runtime }),
    ],
    [
      "an inline environment",
      () => environmentRefSchema.safeParse({ kind: "inline", runtime }),
    ],
  ])("%s accepts an image runtime on write", (_label, parse) => {
    expect(parse().success).toBe(true);
  });

  test("a write rejects an invalid ref", () => {
    expect(
      environmentContentSchema.safeParse({
        runtime: { kind: "image", ref: "Bad Ref" },
      }).success,
    ).toBe(false);
  });

  test("reads accept an image runtime", () => {
    expect(environmentRuntimeReadSchema.parse(runtime)).toEqual(runtime);
    expect(
      environmentRefReadSchema.parse({ kind: "inline", runtime }),
    ).toEqual({ kind: "inline", runtime });
    expect(
      resolvedEnvironmentRefSchema.parse({ kind: "inline", runtime }),
    ).toEqual({ kind: "inline", runtime });
    expect(storedEnvironmentContentSchema.parse({ runtime })).toEqual({
      runtime,
    });
  });

  test("a read still checks the ref", () => {
    expect(
      environmentRuntimeReadSchema.safeParse({ kind: "image", ref: "Bad Ref" })
        .success,
    ).toBe(false);
  });

  test("stored content reads any ref string", () => {
    const stored = { runtime: { kind: "image", ref: "Bad Ref" } } as const;
    expect(storedEnvironmentContentSchema.parse(stored)).toEqual(stored);
  });
});

describe("environment connectors", () => {
  test.each([
    ["named environment content", () => environmentContentSchema],
    ["an inline environment", () => environmentRefSchema],
  ])("%s rejects connectors on write, naming the import", (_label, schema) => {
    const parsed = schema().safeParse({
      kind: "inline",
      connectors: ["datadog"],
    });
    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([
      expect.stringContaining(
        'import { datadog } from "@scarn/sdk/connectors"',
      ),
    ]);
  });
});

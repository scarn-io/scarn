import { describe, expect, test } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  EnvironmentVersionEntity,
  hashEnvironmentContent,
  normalizeEnvironmentContent,
} from "@/pipeline-definitions/environment/domain/environment-version-entity";
import { CoreValidationError } from "@/lib/errors";

const ddApiKey = {
  name: "DD_API_KEY",
  source: "secret",
  secretName: "DD_API_KEY",
} as const;
const ddApplicationKey = {
  name: "DD_APPLICATION_KEY",
  source: "inherit",
  from: "DD_APPLICATION_KEY",
  secret: true,
  optional: false,
} as const;
const datadogVars = [ddApiKey, ddApplicationKey];

const invalidMessage = (content: object): string => {
  try {
    normalizeEnvironmentContent(content);
  } catch (error) {
    if (error instanceof CoreValidationError) {
      expect(error.code).toBe("ENVIRONMENT_CONTENT_INVALID");
      return error.message;
    }
    throw error;
  }
  throw new Error("expected the content to be rejected");
};

describe("environment content validation", () => {
  test("accepts a full environment", () => {
    expect(
      normalizeEnvironmentContent({
        description: "Frontend",
        runtime: { kind: "managed", id: "bun1" },
        vars: datadogVars,
      }),
    ).toMatchSnapshot();
  });

  test("accepts empty content", () => {
    expect(normalizeEnvironmentContent({})).toEqual({});
  });

  test("drops empty vars", () => {
    expect(normalizeEnvironmentContent({ vars: [] })).toEqual({});
  });

  test("rejects an invalid runtime", () => {
    expect(invalidMessage({ runtime: { kind: "spaceship" } })).toContain(
      "runtime",
    );
    expect(
      invalidMessage({ runtime: { kind: "managed", id: "nope" } }),
    ).toContain("runtime");
  });

  test("rejects `kind` (it is not an inline environment)", () => {
    expect(invalidMessage({ kind: "inline" })).toContain("kind");
  });

  test("rejects a branch", () => {
    expect(invalidMessage({ branch: "main" })).toContain(
      "environments have no branch; use the step's repo baseBranch",
    );
  });

  test("rejects connectors, naming the import that replaces them", () => {
    expect(invalidMessage({ connectors: ["datadog"] })).toContain(
      'import { datadog } from "@scarn/sdk/connectors"',
    );
  });

  test("rejects a secret var with a default", () => {
    expect(
      invalidMessage({
        vars: [
          {
            name: "TOKEN",
            source: "inherit",
            from: "TOKEN",
            secret: true,
            optional: false,
            default: "plaintext",
          },
        ],
      }),
    ).toContain("a secret cannot carry a default");
  });

  test("rejects setup vars on a host runtime", () => {
    expect(
      invalidMessage({
        runtime: { kind: "host" },
        vars: [
          {
            name: "A",
            source: "value",
            value: "1",
            secret: false,
            applies: "setup",
          },
        ],
      }),
    ).toContain("runtime 'host' has no container to set up");
  });
});

describe("environment content hash", () => {
  test("ignores object key order", () => {
    expect(
      hashEnvironmentContent(
        normalizeEnvironmentContent({
          description: "x",
          runtime: { kind: "host" },
        }),
      ),
    ).toBe(
      hashEnvironmentContent(
        normalizeEnvironmentContent({
          runtime: { kind: "host" },
          description: "x",
        }),
      ),
    );
  });

  test("treats empty lists as omitted", () => {
    expect(
      hashEnvironmentContent(normalizeEnvironmentContent({ vars: [] })),
    ).toBe(hashEnvironmentContent(normalizeEnvironmentContent({})));
  });

  test("changes with the description", () => {
    expect(
      hashEnvironmentContent(normalizeEnvironmentContent({ description: "a" })),
    ).not.toBe(
      hashEnvironmentContent(normalizeEnvironmentContent({ description: "b" })),
    );
  });
});

describe("EnvironmentVersionEntity", () => {
  test("create hashes the normalized content", () => {
    const version = EnvironmentVersionEntity.create({
      environmentId: createUuidV7(),
      version: 1,
      content: { runtime: { kind: "host" }, vars: [] },
      createdByUserId: createUuidV7(),
      createdAt: new Date(),
    });
    expect(version.content).toEqual({ runtime: { kind: "host" } });
    expect(version.contentHash).toBe(
      hashEnvironmentContent({ runtime: { kind: "host" } }),
    );
  });

  test("rejects a version below 1", () => {
    expect(() =>
      EnvironmentVersionEntity.create({
        environmentId: createUuidV7(),
        version: 0,
        content: {},
        createdByUserId: createUuidV7(),
        createdAt: new Date(),
      }),
    ).toThrow(CoreValidationError);
  });
});

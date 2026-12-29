import { describe, expect, test } from "bun:test";
import * as sdkEnvVars from "../../../sdks/js/src/env-vars";
import * as sdkManagedRuntimes from "../../../sdks/js/src/managed-runtimes";
import * as envVars from "../../src/environment/env-vars";
import * as managedRuntimes from "../../src/environment/managed-runtimes";

/**
 * The SDK keeps internal copies of some environment rules (it can't import
 * shared-core). Each copy runs here next to its original on the same cases.
 */
describe("SDK env-vars copy", () => {
  test("constants match", () => {
    expect(sdkEnvVars.ENV_VAR_NAME_PATTERN.source).toBe(
      envVars.ENV_VAR_NAME_PATTERN.source,
    );
    expect(sdkEnvVars.RESERVED_ENV_VAR_NAMES).toEqual(
      envVars.RESERVED_ENV_VAR_NAMES,
    );
    expect(sdkEnvVars.RESERVED_ENV_VAR_PREFIX).toBe(
      envVars.RESERVED_ENV_VAR_PREFIX,
    );
    expect(sdkEnvVars.MAX_ENV_VARS).toBe(envVars.MAX_ENV_VARS);
    expect(sdkEnvVars.MAX_ENV_VAR_NAME_LENGTH).toBe(
      envVars.MAX_ENV_VAR_NAME_LENGTH,
    );
    expect(sdkEnvVars.MAX_ENV_VAR_VALUE_LENGTH).toBe(
      envVars.MAX_ENV_VAR_VALUE_LENGTH,
    );
    expect(sdkEnvVars.envVarAppliesValues).toEqual(envVars.envVarAppliesValues);
  });

  const names = [
    "NODE_ENV",
    "_X",
    "lower",
    "SCARN_TOKEN",
    "scarn_token",
    "HOME",
    "PATH",
    "1BAD",
    "A".repeat(200),
  ];

  test.each(names)("name rules agree on %p", (name) => {
    expect(sdkEnvVars.isReservedEnvVarName(name)).toBe(
      envVars.isReservedEnvVarName(name),
    );
    expect(sdkEnvVars.isUninheritableWorkerEnvVarName(name)).toBe(
      envVars.isUninheritableWorkerEnvVarName(name),
    );
  });

  test.each([
    "plain",
    "{{input.url}}",
    "a {{input.x.y}} b",
    "{{inputs.x}}",
    "{{ input.x }}",
    "{{input.}}",
  ])("containsInputToken agrees on %p", (value) => {
    expect(sdkEnvVars.containsInputToken(value)).toBe(
      envVars.containsInputToken(value),
    );
  });

  const entries = [
    { name: "A", source: "value", value: "1", secret: false },
    { name: "A", source: "value", value: "1", secret: true },
    { name: "A", source: "value", value: "{{input.x}}", secret: true },
    { name: "SCARN_X", source: "value", value: "1", secret: false },
    { name: "A", source: "value", value: "x".repeat(5000), secret: false },
    { name: "A", source: "value", value: "1", secret: false, applies: "both" },
    { name: "A", source: "value", value: "1", secret: false, extra: 1 },
    { name: "A", source: "inherit", from: "A", secret: false, optional: false },
    {
      name: "A",
      source: "inherit",
      from: "SCARN_TOKEN",
      secret: false,
      optional: false,
    },
    {
      name: "A",
      source: "inherit",
      from: "a-b",
      secret: false,
      optional: false,
    },
    {
      name: "A",
      source: "inherit",
      from: "A",
      secret: true,
      optional: false,
      default: "x",
    },
    {
      name: "A",
      source: "inherit",
      from: "A",
      secret: false,
      optional: true,
      default: "x",
      mcp: "server",
    },
    {
      name: "A",
      source: "inherit",
      from: "A",
      secret: false,
      optional: false,
      mcp: "",
    },
    { name: "A", source: "secret", secretName: "TOKEN" },
    { name: "A", source: "secret", secretName: "SCARN_TOKEN" },
    { name: "A", source: "secret", secretName: "bad-name" },
  ];

  const pairs = [
    ["value", sdkEnvVars.valueEnvVarSchema, envVars.valueEnvVarSchema],
    ["inherit", sdkEnvVars.inheritEnvVarSchema, envVars.inheritEnvVarSchema],
    ["secret", sdkEnvVars.secretEnvVarSchema, envVars.secretEnvVarSchema],
  ] as const;

  test.each(
    pairs.flatMap(([kind, sdk, original]) =>
      entries
        .filter((entry) => entry.source === kind)
        .map(
          (entry) =>
            [kind, JSON.stringify(entry), sdk, original, entry] as const,
        ),
    ),
  )("%s entry schema agrees on %s", (_kind, _label, sdk, original, entry) => {
    const sdkResult = sdk.safeParse(entry);
    const originalResult = original.safeParse(entry);
    expect(sdkResult.success).toBe(originalResult.success);
    if (sdkResult.success && originalResult.success) {
      expect(sdkResult.data).toEqual(originalResult.data);
    }
  });
});

describe("SDK managed-runtimes copy", () => {
  test("ids and default match", () => {
    expect(sdkManagedRuntimes.MANAGED_RUNTIME_IDS).toEqual(
      managedRuntimes.MANAGED_RUNTIME_IDS,
    );
    expect(sdkManagedRuntimes.DEFAULT_CODE_STEP_RUNTIME_ID).toBe(
      managedRuntimes.DEFAULT_CODE_STEP_RUNTIME_ID,
    );
  });

  test.each(["bun1", "node24", "node22", "", "BUN1"])(
    "the id schema agrees on %p",
    (id) => {
      expect(
        sdkManagedRuntimes.managedRuntimeIdSchema.safeParse(id).success,
      ).toBe(managedRuntimes.managedRuntimeIdSchema.safeParse(id).success);
    },
  );
});

import { describe, expect, test } from "bun:test";
import { Env, defineCodeStep, defineStep } from "@scarn/sdk";
import type { RuntimeSpec } from "@scarn/sdk/environments";
import { toStepSpec, type StepDefinitionSpec } from "@scarn/sdk/steps";
import { checkStepEnvironmentFormats } from "../../src/environment";

/**
 * Format cases that used to be the SDK's define-time and offline checks: the
 * runtime kind and its details, a named environment's name and a secret's
 * name.
 */
describe("checkStepEnvironmentFormats", () => {
  const checkRuntime = (steps: StepDefinitionSpec[]) =>
    checkStepEnvironmentFormats(steps);

  test("managed details require the managed kind, and vice versa", () => {
    const step: StepDefinitionSpec = defineStep({
      key: "step",
      name: "Step",
      agentPrompt: "go",
    });
    expect(
      checkRuntime([
        {
          ...step,
          environment: {
            kind: "inline",
            envJson: null,
            runtime: { kind: "managed" } as RuntimeSpec,
          },
        },
      ]),
    ).toHaveLength(1);
    expect(
      checkRuntime([
        {
          ...step,
          environment: {
            kind: "inline",
            envJson: null,
            runtime: { id: "bun1" } as unknown as RuntimeSpec,
          },
        },
      ]),
    ).toHaveLength(1);
    expect(
      checkRuntime([
        {
          ...step,
          environment: {
            kind: "inline",
            envJson: null,
            runtime: {
              kind: "host",
              config: "ci/devcontainer.json",
            } as RuntimeSpec,
          },
        },
      ]),
    ).toHaveLength(1);
  });

  test.each([null, "host", "devcontainer", "managed"] as const)(
    "validates every detail combination for runtime kind %p",
    (runtimeKind) => {
      const step: StepDefinitionSpec = defineStep({
        key: "matrix",
        name: "Matrix",
        agentPrompt: "go",
      });
      for (const managedRuntime of [null, "bun1"] as const) {
        for (const devcontainerConfigPath of [null, "ci/devcontainer.json"]) {
          const valid =
            (runtimeKind === "managed"
              ? managedRuntime !== null
              : managedRuntime === null) &&
            (runtimeKind === "devcontainer" || devcontainerConfigPath === null);
          const runtime = {
            ...(runtimeKind === null ? {} : { kind: runtimeKind }),
            ...(managedRuntime === null ? {} : { id: managedRuntime }),
            ...(devcontainerConfigPath === null
              ? {}
              : { config: devcontainerConfigPath }),
          };
          expect(
            checkRuntime([
              {
                ...step,
                environment: {
                  kind: "inline",
                  envJson: null,
                  ...(Object.keys(runtime).length === 0
                    ? {}
                    : { runtime: runtime as RuntimeSpec }),
                },
              },
            ]).length === 0,
          ).toBe(valid);
        }
      }
    },
  );

  test("checks a named environment's name", () => {
    const step = defineCodeStep({
      key: "code",
      name: "Code",
      environment: "unknown-locally",
      fn: () => ({}),
    });
    expect(checkStepEnvironmentFormats([toStepSpec(step)])).toEqual([]);
    const issues = checkStepEnvironmentFormats([
      { ...toStepSpec(step), environment: { kind: "named", name: "../bad" } },
    ]);
    expect(issues.map(({ check, severity }) => ({ check, severity }))).toEqual([
      { check: "runtime", severity: "error" },
    ]);
  });

  test("rejects a reserved secret name", () => {
    const spec = defineStep({
      key: "s",
      name: "S",
      environment: { vars: () => ({ TOKEN: Env.secret("SCARN_TOKEN") }) },
      agentPrompt: "go",
    });
    const messages = checkStepEnvironmentFormats([toStepSpec(spec)]).map(
      (issue) => issue.message,
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('("TOKEN") secretName: is reserved');
  });
});

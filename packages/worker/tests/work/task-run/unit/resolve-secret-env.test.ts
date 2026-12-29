import { afterEach, describe, expect, test, vi } from "bun:test";
import type { EnvVarSpec } from "@scarn/shared-core/environment";
import {
  planDryRunSecretEnv,
  resolveSecretEnv,
  type RequestProjectSecrets,
  type SecretWithheldReason,
} from "../../../../src/work/task-run/application/resolve-secret-env";
import {
  MissingStepEnvError,
  resolveStepEnv,
  SecretWithheldError,
} from "../../../../src/work/task-run/application/resolve-step-env";
import { buildTaskRunFailurePayload } from "../../../../src/work/task-run/application/build-task-run-failure-payload";

const secret = (
  name: string,
  secretName = name,
  applies: "agent" | "setup" | "both" = "agent",
): EnvVarSpec => ({ name, source: "secret", secretName, applies });

function scarnReturning(
  secrets: Record<string, string>,
  withheld: Record<string, SecretWithheldReason> = {},
): ReturnType<typeof vi.fn<RequestProjectSecrets>> {
  return vi.fn<RequestProjectSecrets>((names) =>
    Promise.resolve({
      secrets: Object.fromEntries(
        names
          .filter((name) => secrets[name] !== undefined && !withheld[name])
          .map((name) => [name, { value: secrets[name] ?? "" }]),
      ),
      missing: names.filter(
        (name) => secrets[name] === undefined && !withheld[name],
      ),
      withheld: names.flatMap((name) => {
        const reason = withheld[name];
        return reason === undefined ? [] : [{ name, reason }];
      }),
    }),
  );
}

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a throw");
}

describe("resolveSecretEnv", () => {
  afterEach(() => {
    delete process.env["SHELL_SECRET"];
  });

  test("the worker's .scarn/.env value beats the Scarn value", async () => {
    const requestSecrets = scarnReturning({
      DD_KEY: "scarn-value",
      OTHER: "scarn-other",
    });
    const result = await resolveSecretEnv({
      envVars: [secret("DD_API_KEY", "DD_KEY"), secret("OTHER")],
      localEnvVars: { DD_KEY: "worker-value" },
      requestSecrets,
    });

    expect(requestSecrets).toHaveBeenCalledTimes(1);
    expect(requestSecrets).toHaveBeenCalledWith(["OTHER"]);
    expect(result.values).toEqual({
      DD_KEY: "worker-value",
      OTHER: "scarn-other",
    });
    expect(result.sources).toEqual({ DD_KEY: "worker", OTHER: "scarn" });
  });

  test("makes no call when .scarn/.env has every name", async () => {
    const requestSecrets = scarnReturning({});
    const result = await resolveSecretEnv({
      envVars: [secret("A_TOKEN"), secret("B_TOKEN", "A_TOKEN", "setup")],
      localEnvVars: { A_TOKEN: "local" },
      requestSecrets,
    });

    expect(requestSecrets).not.toHaveBeenCalled();
    expect(result.values).toEqual({ A_TOKEN: "local" });
  });

  test("makes no call when no var reads a secret", async () => {
    const requestSecrets = scarnReturning({});
    await resolveSecretEnv({ envVars: [], localEnvVars: {}, requestSecrets });
    expect(requestSecrets).not.toHaveBeenCalled();
  });

  test("ignores process.env for secret vars", async () => {
    process.env["SHELL_SECRET"] = "from-the-shell";
    const requestSecrets = scarnReturning({ SHELL_SECRET: "from-scarn" });
    const result = await resolveSecretEnv({
      envVars: [secret("SHELL_SECRET")],
      localEnvVars: {},
      requestSecrets,
    });

    expect(requestSecrets).toHaveBeenCalledWith(["SHELL_SECRET"]);
    expect(result.values).toEqual({ SHELL_SECRET: "from-scarn" });
    expect(() =>
      resolveStepEnv({
        envVars: [secret("SHELL_SECRET")],
        inputJson: {},
        workerEnv: { ...process.env },
        projectSecrets: {},
      }),
    ).toThrow(MissingStepEnvError);
  });

  test("requests each secret name once", async () => {
    const requestSecrets = scarnReturning({ SHARED: "v" });
    await resolveSecretEnv({
      envVars: [secret("A", "SHARED"), secret("B", "SHARED")],
      localEnvVars: {},
      requestSecrets,
    });
    expect(requestSecrets).toHaveBeenCalledWith(["SHARED"]);
  });

  test("returns the names Scarn withheld, with their reasons", async () => {
    const requestSecrets = scarnReturning(
      { SENT: "v", HELD: "h", ROLE: "r" },
      { HELD: "not_sendable", ROLE: "permission" },
    );
    const result = await resolveSecretEnv({
      envVars: [secret("SENT"), secret("HELD"), secret("ROLE")],
      localEnvVars: {},
      requestSecrets,
    });

    expect(result.values).toEqual({ SENT: "v" });
    expect(result.withheld).toEqual({
      HELD: "not_sendable",
      ROLE: "permission",
    });
  });

  test("a .scarn/.env value wins over a withheld one", async () => {
    const requestSecrets = scarnReturning(
      { HELD: "scarn" },
      { HELD: "not_sendable" },
    );
    const result = await resolveSecretEnv({
      envVars: [secret("HELD")],
      localEnvVars: { HELD: "local" },
      requestSecrets,
    });

    expect(requestSecrets).not.toHaveBeenCalled();
    expect(result.values).toEqual({ HELD: "local" });
    expect(result.withheld).toEqual({});
    expect(
      resolveStepEnv({
        envVars: [secret("HELD")],
        inputJson: {},
        workerEnv: {},
        projectSecrets: result.values,
        withheldSecrets: result.withheld,
      }).stepEnv,
    ).toEqual({ HELD: "local" });
  });
});

describe("resolveStepEnv with withheld secrets", () => {
  test("one withheld secret fails with its fix and SCARN_SECRET_WITHHELD", () => {
    const error = caught(() =>
      resolveStepEnv({
        envVars: [secret("DD_API_KEY", "DD_KEY")],
        inputJson: {},
        workerEnv: {},
        projectSecrets: {},
        withheldSecrets: { DD_KEY: "not_sendable" },
      }),
    );

    expect(error).toBeInstanceOf(SecretWithheldError);
    const withheld = error as SecretWithheldError;
    expect(withheld.withheld).toEqual([
      { secretName: "DD_KEY", reason: "not_sendable" },
    ]);
    expect(withheld.message).toContain(
      `Turn on "Can be sent to workers" for DD_KEY in Settings → Secrets, or set DD_KEY in this machine's .scarn/.env.`,
    );
    expect(buildTaskRunFailurePayload(withheld).errorJson).toMatchObject({
      name: "Scarn.SecretWithheld",
      code: "SCARN_SECRET_WITHHELD",
    });
  });

  test("a permission-withheld secret says to ask an admin", () => {
    const error = caught(() =>
      resolveStepEnv({
        envVars: [secret("GH_TOKEN")],
        inputJson: {},
        workerEnv: {},
        projectSecrets: {},
        withheldSecrets: { GH_TOKEN: "permission" },
      }),
    ) as SecretWithheldError;

    expect(error.message).toContain(
      "Your project role can't receive secret values. Ask an admin, or set GH_TOKEN in .scarn/.env.",
    );
  });

  test("withheld and missing names appear in one error", () => {
    const error = caught(() =>
      resolveStepEnv({
        envVars: [
          secret("HELD"),
          secret("ABSENT"),
          {
            name: "AWS_PROFILE",
            source: "inherit",
            from: "AWS_PROFILE",
            secret: false,
            optional: false,
            applies: "agent",
          },
        ],
        inputJson: {},
        workerEnv: {},
        projectSecrets: {},
        withheldSecrets: { HELD: "not_sendable" },
      }),
    );

    expect(error).toBeInstanceOf(SecretWithheldError);
    const withheld = error as SecretWithheldError;
    expect(withheld.withheld.map(({ secretName }) => secretName)).toEqual([
      "HELD",
    ]);
    expect(withheld.missing).toEqual([
      "ABSENT (project secret)",
      "AWS_PROFILE",
    ]);
    expect(withheld.message).toContain("HELD");
    expect(withheld.message).toContain("ABSENT (project secret), AWS_PROFILE");
  });
});

describe("resolveStepEnv with project secrets", () => {
  test("routes secret values by applies and masks them", () => {
    const result = resolveStepEnv({
      envVars: [
        secret("AGENT_KEY", "K1"),
        secret("SETUP_KEY", "K2", "setup"),
        secret("BOTH_KEY", "K3", "both"),
      ],
      inputJson: {},
      workerEnv: {},
      projectSecrets: { K1: "value-one", K2: "value-two", K3: "value-three" },
    });

    expect(result.stepEnv).toEqual({
      AGENT_KEY: "value-one",
      BOTH_KEY: "value-three",
    });
    expect(result.setupEnv).toEqual({
      SETUP_KEY: "value-two",
      BOTH_KEY: "value-three",
    });
    expect(result.promptEnv).toEqual({});
    expect(result.secretValues).toEqual([
      "value-one",
      "value-two",
      "value-three",
    ]);
  });

  test("fails once listing every missing secret and worker var", () => {
    let error: unknown;
    try {
      resolveStepEnv({
        envVars: [
          secret("DD_API_KEY", "DD_KEY"),
          {
            name: "AWS_PROFILE",
            source: "inherit",
            from: "AWS_PROFILE",
            secret: false,
            optional: false,
            applies: "agent",
          },
          secret("GH_TOKEN"),
        ],
        inputJson: {},
        workerEnv: {},
        projectSecrets: {},
      });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(MissingStepEnvError);
    const missingError = error as MissingStepEnvError;
    expect(missingError.missing).toEqual([
      "DD_KEY (project secret for DD_API_KEY)",
      "AWS_PROFILE",
      "GH_TOKEN (project secret)",
    ]);
    expect(missingError.message).toContain(
      "set it in .scarn/.env or save it as a project secret",
    );
  });
});

describe("planDryRunSecretEnv", () => {
  test("reports each secret's source without fetching from Scarn", () => {
    const plan = planDryRunSecretEnv(
      [secret("DD_API_KEY", "DD_KEY"), secret("LOCAL")],
      { LOCAL: "local-value" },
    );

    expect(plan.secrets).toEqual([
      {
        name: "DD_API_KEY",
        secretName: "DD_KEY",
        source: "scarn",
        wouldBeWithheld: null,
      },
      {
        name: "LOCAL",
        secretName: "LOCAL",
        source: "worker",
        wouldBeWithheld: null,
      },
    ]);
    expect(plan.values).toEqual({ DD_KEY: "", LOCAL: "local-value" });
  });

  test("predicts what a real run would get withheld, and why", () => {
    const plan = planDryRunSecretEnv(
      [secret("HELD"), secret("SENT"), secret("ABSENT"), secret("LOCAL_HELD")],
      { LOCAL_HELD: "local-value" },
      {
        sendToWorkersByName: { HELD: false, SENT: true, LOCAL_HELD: false },
        canReceiveValues: true,
      },
    );

    expect(
      plan.secrets.map(({ secretName, wouldBeWithheld }) => [
        secretName,
        wouldBeWithheld,
      ]),
    ).toEqual([
      ["HELD", "not_sendable"],
      ["SENT", null],
      ["ABSENT", null],
      ["LOCAL_HELD", null],
    ]);
  });

  test("reports permission for sendable secrets a caller can't receive", () => {
    const plan = planDryRunSecretEnv(
      [secret("HELD"), secret("SENT")],
      {},
      {
        sendToWorkersByName: { HELD: false, SENT: true },
        canReceiveValues: false,
      },
    );

    expect(plan.secrets.map((entry) => entry.wouldBeWithheld)).toEqual([
      "not_sendable",
      "permission",
    ]);
  });
});

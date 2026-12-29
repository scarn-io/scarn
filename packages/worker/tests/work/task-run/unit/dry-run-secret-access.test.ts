import { describe, expect, test } from "bun:test";
import { createScarnClient } from "@scarn/sdk";
import type { EnvVarSpec } from "@scarn/shared-core/environment";
import {
  createDryRunSecretAccessLoader,
  fetchDryRunSecretAccess,
} from "../../../../src/work/task-run/application/fetch-dry-run-secret-access";
import { planDryRunStepEnv } from "../../../../src/work/task-run/application/plan-step-env-with-secrets";

const USER_ID = "user-1";
const PROJECT_ID = "project-1";

function secret(name: string): EnvVarSpec {
  return {
    name,
    source: "secret",
    secretName: name,
    applies: "agent",
  };
}

function fixture(options: { secretsStatus?: number; permissions?: string[] }) {
  const calls: string[] = [];
  const client = createScarnClient("https://scarn.test", {
    fetch: (request) => {
      const url = new URL(
        request instanceof Request ? request.url : String(request),
      );
      calls.push(url.pathname);
      if (url.pathname.endsWith("/secrets")) {
        return Promise.resolve(
          options.secretsStatus && options.secretsStatus !== 200
            ? Response.json(
                { message: "Missing permission secrets:read" },
                { status: options.secretsStatus },
              )
            : Response.json([
                { name: "HELD", sendToWorkers: false },
                { name: "SENT", sendToWorkers: true },
              ]),
        );
      }
      return Promise.resolve(
        Response.json({
          id: PROJECT_ID,
          memberships: [
            { userId: "someone-else", permissions: ["secret-values:read"] },
            { userId: USER_ID, permissions: options.permissions ?? [] },
          ],
        }),
      );
    },
  });
  return { client, calls };
}

describe("fetchDryRunSecretAccess", () => {
  test("reads each secret's flag and the caller's own permission", async () => {
    const { client } = fixture({ permissions: ["secret-values:read"] });

    const result = await fetchDryRunSecretAccess({
      client,
      projectId: PROJECT_ID,
      userId: USER_ID,
    });

    expect(result).toEqual({
      access: {
        sendToWorkersByName: { HELD: false, SENT: true },
        canReceiveValues: true,
      },
    });
  });

  test("degrades to a note when the caller can't list secrets", async () => {
    const { client } = fixture({ secretsStatus: 403 });

    const result = await fetchDryRunSecretAccess({
      client,
      projectId: PROJECT_ID,
      userId: USER_ID,
    });

    expect(result.access).toBeNull();
    expect(result.note).toContain("Missing permission secrets:read");
  });
});

describe("planDryRunStepEnv with secret access", () => {
  test("fetches once, only when a secret would be requested from Scarn", async () => {
    const { client, calls } = fixture({});
    const loadSecretAccess = createDryRunSecretAccessLoader({
      client,
      projectId: PROJECT_ID,
      userId: USER_ID,
    });
    const input = {
      inputJson: null,
      workerEnv: {},
      opencodeMcpJson: null,
      loadSecretAccess,
    };

    const local = await planDryRunStepEnv({
      ...input,
      envVars: [secret("HELD")],
      localEnvVars: { HELD: "local" },
    });
    expect(calls).toEqual([]);
    expect(local.secrets[0]?.wouldBeWithheld).toBeNull();

    const first = await planDryRunStepEnv({
      ...input,
      envVars: [secret("HELD"), secret("SENT")],
      localEnvVars: {},
    });
    await planDryRunStepEnv({
      ...input,
      envVars: [secret("SENT")],
      localEnvVars: {},
    });

    expect(calls).toHaveLength(2);
    expect(first.secrets.map((entry) => entry.wouldBeWithheld)).toEqual([
      "not_sendable",
      "permission",
    ]);
    expect(first.secretsNote).toBeUndefined();
  });

  test("still plans, with a note, when the access check fails", async () => {
    const { client } = fixture({ secretsStatus: 403 });

    const result = await planDryRunStepEnv({
      envVars: [secret("HELD")],
      inputJson: null,
      workerEnv: {},
      localEnvVars: {},
      opencodeMcpJson: null,
      loadSecretAccess: createDryRunSecretAccessLoader({
        client,
        projectId: PROJECT_ID,
        userId: USER_ID,
      }),
    });

    expect(result.secrets[0]?.wouldBeWithheld).toBeNull();
    expect(result.secretsNote).toContain("Could not check");
  });
});

import { afterEach, describe, expect, test } from "bun:test";
import {
  AuthoringError,
  ScarnApiError,
  ScarnError,
  StepError,
} from "../src/index";
import { ApiTokenAuthError } from "../src/auth/api-token-source";
import { createAutomationsClient } from "../src/clients/automations/automations-client";
import { createConcurrencyGroupsClient } from "../src/concurrency-groups/concurrency-groups-client";
import { MachineOverrideOptionError } from "../src/connectors/machine-overrides";
import { createProjectConnectorsClient } from "../src/connectors/project-connectors-client";
import { ProjectRefError } from "../src/defaults/project-ref";
import {
  BrokenDevcontainerReferenceError,
  EnvironmentInvalidError,
  EnvironmentNotFoundError,
} from "../src/environment";
import { AUTHORING_ERROR_CODES } from "../src/pipelines/authoring-error-codes";
import { PipelineBuildError } from "../src/pipelines/errors";
import { ConnectorIdReservedError } from "../src/push/collect-connectors";
import { RenderError } from "../src/render/render-library-setup";
import { McpUnavailableError } from "../src/steps/mcp-errors";
import { isStepError } from "../src/steps/step-error";

const BASE_URL = "https://api.test";

describe("ScarnError", () => {
  const errors: [string, Error][] = [
    ["AuthoringError", new AuthoringError("PIPELINE_REF_COERCED", "bad", null)],
    ["StepError", new StepError("Acme.Failed", "failed")],
    [
      "ScarnApiError",
      new ScarnApiError({ body: { detail: "no" }, status: 500 }),
    ],
    ["EnvironmentNotFoundError", new EnvironmentNotFoundError("web")],
    ["EnvironmentInvalidError", new EnvironmentInvalidError(undefined, [])],
    [
      "BrokenDevcontainerReferenceError",
      new BrokenDevcontainerReferenceError("a.json"),
    ],
    ["ApiTokenAuthError", new ApiTokenAuthError("expired", BASE_URL, 401)],
    ["ConnectorIdReservedError", new ConnectorIdReservedError("github", "x")],
    ["RenderError", new RenderError("bad")],
    [
      "MachineOverrideOptionError",
      new MachineOverrideOptionError("github", "org", "SCARN_X"),
    ],
    ["PipelineBuildError", new PipelineBuildError("p", [])],
    ["ProjectRefError", new ProjectRefError("not_found", "a/b", "missing")],
  ];

  for (const [name, error] of errors) {
    test(`${name} is a ScarnError with a string code and its own name`, () => {
      expect(error).toBeInstanceOf(ScarnError);
      expect(typeof (error as ScarnError).code).toBe("string");
      expect((error as ScarnError).code).not.toBe("");
      expect(error.name).not.toBe("ScarnError");
    });
  }

  test("AuthoringError carries its code and site", () => {
    const error = new AuthoringError("PIPELINE_REF_COERCED", "bad");
    expect(error.code).toBe("PIPELINE_REF_COERCED");
    expect(error.name).toBe("AuthoringError");
    expect(error.site).not.toBeNull();
  });
});

describe("AuthoringErrorCode", () => {
  test("codes are unique <KIND>_<RULE> names", () => {
    expect(new Set(AUTHORING_ERROR_CODES).size).toBe(
      AUTHORING_ERROR_CODES.length,
    );
    for (const code of AUTHORING_ERROR_CODES) {
      expect(code).toMatch(/^[A-Z]+(_[A-Z]+)+$/);
    }
  });
});

describe("StepError", () => {
  test("keeps the given code, and defaults to SCARN_STEP_ERROR", () => {
    expect(new StepError("Acme.Failed", "x", { code: "E1" }).code).toBe("E1");
    expect(new StepError("Acme.Failed", "x").code).toBe("SCARN_STEP_ERROR");
  });

  test("keeps the pipeline error name and the brand", () => {
    const error = new McpUnavailableError("down", "no_bridge", "x");
    expect(error).toBeInstanceOf(ScarnError);
    expect(error.name).toBe("Scarn.McpUnavailable");
    expect(error.code).toBe("SCARN_MCP_UNAVAILABLE");
    expect(isStepError(error)).toBe(true);
  });
});

describe("ScarnApiError from the clients", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  function respond(status: number, body: object) {
    globalThis.fetch = (() =>
      Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/problem+json" },
        }),
      )) as unknown as typeof fetch;
  }

  async function caught(run: () => Promise<unknown>): Promise<ScarnApiError> {
    try {
      await run();
    } catch (error) {
      expect(error).toBeInstanceOf(ScarnApiError);
      return error as ScarnApiError;
    }
    throw new Error("expected a rejection");
  }

  test("automations: code, HTTP status, issues and meta", async () => {
    const issue = { code: "bad", path: "/on", message: "Bad trigger" };
    respond(409, {
      detail: "busy",
      code: "CONCURRENCY_GROUP_FULL",
      meta: { heldBy: ["task-1"], errors: [issue] },
    });
    const error = await caught(() =>
      createAutomationsClient(BASE_URL).runSchedule("p", "k", "r"),
    );
    expect(error.message).toBe("busy");
    expect(error.code).toBe("CONCURRENCY_GROUP_FULL");
    expect(error.status).toBe(409);
    expect(error.issues).toEqual([issue]);
    expect(error.meta["heldBy"]).toEqual(["task-1"]);
  });

  test("concurrency groups: falls back to API_ERROR and the HTTP status", async () => {
    respond(500, { title: "Server error" });
    const error = await caught(() =>
      createConcurrencyGroupsClient(BASE_URL).listByProjectId("p"),
    );
    expect(error.code).toBe("API_ERROR");
    expect(error.status).toBe(500);
    expect(error.issues).toEqual([]);
  });

  test("project connectors: the HTTP status", async () => {
    respond(403, { detail: "forbidden", code: "PROJECT_FORBIDDEN" });
    const error = await caught(() =>
      createProjectConnectorsClient(BASE_URL).put("p", { connectors: [] }),
    );
    expect(error.code).toBe("PROJECT_FORBIDDEN");
    expect(error.status).toBe(403);
  });
});

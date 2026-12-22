import { describe, expect, test } from "bun:test";
import {
  CoreError,
  CoreValidationError,
  PersistenceError,
  ResourceNotFoundError,
  UsageLimitExceededError,
} from "@scarn/core";
import {
  StoreProjectFullError,
  StoreWritesRefusedError,
} from "@scarn/core/store/store-entry/domain/store-entry";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { managedConnectionNotReady } from "@scarn/core/connections/managed-mcp-connection/application/acquire-managed-access-token";
import { ConcurrencyGroupFullError } from "@scarn/core/tasks/task/application/task-group";
import {
  InternalServerError,
  InvalidCookie,
  NotFound,
  ParseError,
  status,
  t,
  ValidationError,
} from "elysia";
import { createProblemDetails, getRetryAfterSeconds } from "./problem-details";

const request = new Request("http://localhost/api/work-items/test");

describe("createProblemDetails", () => {
  test("preserves typed client-safe core errors", () => {
    const problem = createProblemDetails({
      error: new CoreValidationError(
        "Work item title is required",
        "WORK_ITEM_TITLE_REQUIRED",
      ),
      request,
    });

    expect(problem.status).toBe(422);
    expect(problem.title).toBe("Work item title is required");
    expect(problem.detail).toBe("Work item title is required");
    expect(problem.code).toBe("WORK_ITEM_TITLE_REQUIRED");
  });

  test("passes a validation error's meta through to the client", () => {
    const markers = [
      { markerIndex: 0, caption: "Recording", reason: "expired" },
    ];
    const problem = createProblemDetails({
      error: new CoreValidationError(
        "Artifacts unavailable",
        "artifact_unavailable",
        { markers },
      ),
      request,
    });

    expect(problem.status).toBe(422);
    expect(problem.code).toBe("artifact_unavailable");
    expect(problem.meta).toEqual({ markers });
  });

  test("lists a refused store batch's keys as failures", () => {
    const problem = createProblemDetails({
      error: new StoreWritesRefusedError([
        { key: "a", code: "STORE_VERSION_CONFLICT" },
        { key: "b", code: "STORE_VALUE_TOO_LARGE" },
      ]),
      request,
    });

    expect(problem.status).toBe(422);
    expect(problem.code).toBe("STORE_WRITES_REFUSED");
    expect(problem.failures).toEqual([
      { key: "a", code: "STORE_VERSION_CONFLICT" },
      { key: "b", code: "STORE_VALUE_TOO_LARGE" },
    ]);
  });

  test("passes a full store's current and limit through", () => {
    const problem = createProblemDetails({
      error: new StoreProjectFullError(10, 10),
      request,
    });

    expect(problem.status).toBe(409);
    expect(problem.meta).toEqual({ current: 10, limit: 10 });
    expect(problem.failures).toBeUndefined();
  });

  test("passes a usage refusal's current and limit through without the org", () => {
    const problem = createProblemDetails({
      error: new UsageLimitExceededError("storage", {
        orgId: "org-1",
        period: "2032-05",
        current: 90,
        limit: 100,
      }),
      request,
    });

    expect(problem.status).toBe(402);
    expect(problem.code).toBe("USAGE_LIMIT_EXCEEDED_STORAGE");
    expect(problem.meta).toEqual({
      kind: "storage",
      period: "2032-05",
      current: 90,
      limit: 100,
    });
  });

  test("omits meta from non-validation errors", () => {
    const problem = createProblemDetails({
      error: new ResourceNotFoundError("Artifact", "abc"),
      request,
    });

    expect(problem.status).toBe(404);
    expect(problem.meta).toBeUndefined();
  });

  test("passes a not-ready managed connection's state and reason through", () => {
    const problem = createProblemDetails({
      error: managedConnectionNotReady("reconnect_required", "refresh_failed"),
      request,
    });

    expect(problem.status).toBe(409);
    expect(problem.code).toBe("MANAGED_CONNECTION_NOT_READY");
    expect(problem.meta).toEqual({
      state: "reconnect_required",
      reasonCode: "refresh_failed",
    });
  });

  test("names the full concurrency group and its holders in meta", () => {
    const heldBy = [
      parseUuidV7("019a0000-0000-7000-8000-000000000001"),
      parseUuidV7("019a0000-0000-7000-8000-000000000002"),
    ];
    const named = createProblemDetails({
      error: new ConcurrencyGroupFullError(
        { kind: "named", name: "jira", scope: "" },
        heldBy,
      ),
      request,
    });
    const step = createProblemDetails({
      error: new ConcurrencyGroupFullError(
        { kind: "step", name: "review", scope: "work-item-1" },
        heldBy,
      ),
      request,
    });
    const schedule = createProblemDetails({
      error: new ConcurrencyGroupFullError(
        { kind: "schedule", name: "schedule-1", scope: "" },
        heldBy,
      ),
      request,
    });

    expect(named.status).toBe(409);
    expect(named.code).toBe("Scarn.ConcurrencyGroupFull");
    expect(named.meta).toEqual({
      group: { kind: "named", name: "jira", scope: null },
      heldBy,
    });
    expect(step.meta).toEqual({
      stepKey: "review",
      group: { kind: "step", name: "review", scope: "work-item-1" },
      heldBy,
    });
    expect(schedule.meta).toEqual({
      scheduleId: "schedule-1",
      group: { kind: "schedule", name: "schedule-1", scope: null },
      heldBy,
    });
  });

  test("reads a back-off from meta.retryAfterSeconds without exposing meta", () => {
    const error = new CoreError({
      code: "BUSY",
      message: "Busy",
      status: 503,
      meta: { retryAfterSeconds: 1 },
    });

    expect(getRetryAfterSeconds(error)).toBe(1);
    expect(createProblemDetails({ error, request }).meta).toBeUndefined();
    expect(
      getRetryAfterSeconds(new ResourceNotFoundError("Artifact", "abc")),
    ).toBeUndefined();
  });

  test("hides internal error details when expose is false", () => {
    const problem = createProblemDetails({
      error: new PersistenceError(
        "Failed to save work item abc",
        "WORK_ITEM_SAVE_FAILED",
      ),
      request,
    });

    expect(problem.status).toBe(500);
    expect(problem.title).toBe("Internal Server Error");
    expect(problem.detail).toBe("An unexpected error occurred.");
    expect(problem.code).toBe("WORK_ITEM_SAVE_FAILED");
  });

  test("treats an untyped thrown error as an unknown internal error", () => {
    const problem = createProblemDetails({ error: new Error("boom"), request });

    expect(problem).toMatchObject({
      type: "urn:problem-type:scarn:api:internal-server-error",
      title: "Internal Server Error",
      status: 500,
      detail: "An unexpected error occurred.",
      code: "UNKNOWN",
    });
  });

  test("describes request validation failures with per-field issues", () => {
    const schema = t.Object({ name: t.String() });
    const value = { name: 1 };
    const error = new ValidationError(
      "body",
      value,
      () => [
        { instancePath: "/name", message: "Expected string", keyword: "type" },
      ],
      schema,
    );

    const problem = createProblemDetails({ error, request });

    expect(problem).toMatchObject({
      type: "urn:problem-type:scarn:api:validation",
      title: "Unprocessable Content",
      status: 422,
      detail: "Request validation failed.",
      code: "VALIDATION",
    });
    expect(problem.errors).toEqual([
      { path: "name", message: "Expected string", summary: "Expected string" },
    ]);
  });

  test("maps Elysia's not-found error to NOT_FOUND", () => {
    const problem = createProblemDetails({ error: new NotFound(), request });

    expect(problem).toMatchObject({
      type: "urn:problem-type:scarn:api:not-found",
      title: "Not Found",
      status: 404,
      code: "NOT_FOUND",
    });
  });

  test("maps Elysia's parse error to PARSE", () => {
    const problem = createProblemDetails({ error: new ParseError(), request });

    expect(problem).toMatchObject({
      type: "urn:problem-type:scarn:api:parse",
      title: "Bad Request",
      status: 400,
      detail: "The request body could not be parsed.",
      code: "PARSE",
    });
  });

  test("maps a bad cookie signature to INVALID_COOKIE_SIGNATURE", () => {
    const problem = createProblemDetails({
      error: InvalidCookie.signature("session"),
      request,
    });

    expect(problem).toMatchObject({
      type: "urn:problem-type:scarn:api:invalid-cookie-signature",
      title: "Bad Request",
      status: 400,
      code: "INVALID_COOKIE_SIGNATURE",
    });
  });

  test("maps Elysia's internal server error to INTERNAL_SERVER_ERROR", () => {
    const problem = createProblemDetails({
      error: new InternalServerError("database exploded"),
      request,
    });

    expect(problem).toMatchObject({
      type: "urn:problem-type:scarn:api:internal-server-error",
      title: "Internal Server Error",
      status: 500,
      detail: "An unexpected error occurred.",
      code: "INTERNAL_SERVER_ERROR",
    });
  });

  test("reports a thrown status() by its numeric code", () => {
    const problem = createProblemDetails({
      error: status(409, "Taken"),
      request,
    });

    expect(problem).toMatchObject({
      type: "urn:problem-type:scarn:api:http-409",
      title: "Request Failed",
      status: 409,
      code: "409",
    });
    expect(problem.detail).toBeUndefined();
  });
});

import { Elysia } from "elysia";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createAppContext, type AppContext } from "@scarn/core/lib/di";
import type {
  OutboxDispatchOptions,
  OutboxDispatchResult,
} from "@scarn/core/lib/outbox/dispatch-outbox";
import { OutboxHandlerRegistry } from "@scarn/core/lib/outbox/outbox-handler-registry";
import { apiErrorHandler } from "../error-handler";
import {
  createOutboxDispatchRoutes,
  OUTBOX_DISPATCH_DEFAULT_BUDGET_MS,
  OUTBOX_DISPATCH_DEFAULT_LIMIT,
} from "./outbox-dispatch";

const SECRET = "test-outbox-dispatch-token-0123456789abcdef";
const OTHER_SECRET = "test-automation-schedule-tick-token-0123456789";

const RESULT: OutboxDispatchResult = {
  claimed: 4,
  sent: 1,
  retrying: 1,
  failed: 1,
  cancelled: 1,
  lost: 0,
  recovered: 2,
  unreadable: 0,
};

const buildApp = (appContext: AppContext) =>
  new Elysia()
    .onError((context) => apiErrorHandler(context))
    .use(createOutboxDispatchRoutes(appContext));

const post = (
  app: ReturnType<typeof buildApp>,
  { headers, search = "" }: { headers?: HeadersInit; search?: string } = {},
) =>
  app.handle(
    new Request(`http://localhost/internal/outbox/dispatch${search}`, {
      method: "POST",
      headers,
    }),
  );

const withSecret = { authorization: `Bearer ${SECRET}` };

describe("POST /internal/outbox/dispatch", () => {
  const baseContext = createAppContext();
  let calls: OutboxDispatchOptions[];
  let appContext: AppContext;

  let original: string | undefined;
  let originalOther: string | undefined;

  beforeEach(() => {
    calls = [];
    appContext = {
      ...baseContext,
      outbox: {
        ...baseContext.outbox,
        dispatch: (options) => {
          calls.push(options);
          return Promise.resolve(RESULT);
        },
      },
    };
    original = process.env["OUTBOX_DISPATCH_CRON_SECRET"];
    process.env["OUTBOX_DISPATCH_CRON_SECRET"] = SECRET;
    originalOther = process.env["AUTOMATION_SCHEDULE_TICK_CRON_SECRET"];
    process.env["AUTOMATION_SCHEDULE_TICK_CRON_SECRET"] = OTHER_SECRET;
  });

  afterEach(() => {
    if (original === undefined) {
      delete process.env["OUTBOX_DISPATCH_CRON_SECRET"];
    } else {
      process.env["OUTBOX_DISPATCH_CRON_SECRET"] = original;
    }
    if (originalOther === undefined) {
      delete process.env["AUTOMATION_SCHEDULE_TICK_CRON_SECRET"];
    } else {
      process.env["AUTOMATION_SCHEDULE_TICK_CRON_SECRET"] = originalOther;
    }
  });

  test("returns 401 without a bearer token", async () => {
    const res = await post(buildApp(appContext));
    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
  });

  test("returns 401 with a wrong bearer token", async () => {
    const res = await post(buildApp(appContext), {
      headers: { authorization: "Bearer wrong-token" },
    });
    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
  });

  test("returns 401 with a token that only matches another cron secret", async () => {
    const res = await post(buildApp(appContext), {
      headers: { authorization: `Bearer ${OTHER_SECRET}` },
    });
    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
  });

  test("returns 200 with the counts per outcome given a valid OUTBOX_DISPATCH_CRON_SECRET token", async () => {
    const res = await post(buildApp(appContext), { headers: withSecret });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(RESULT);
    expect(calls).toEqual([
      {
        limit: OUTBOX_DISPATCH_DEFAULT_LIMIT,
        budgetMs: OUTBOX_DISPATCH_DEFAULT_BUDGET_MS,
      },
    ]);
  });

  test("passes the batch size and time budget from the query string", async () => {
    const res = await post(buildApp(appContext), {
      headers: withSecret,
      search: "?limit=25&budgetMs=5000",
    });
    expect(res.status).toBe(200);
    expect(calls).toEqual([{ limit: 25, budgetMs: 5000 }]);
  });

  test("rejects a batch size or time budget out of range", async () => {
    for (const search of [
      "?limit=0",
      "?limit=100000",
      "?budgetMs=0",
      "?budgetMs=600000",
    ]) {
      const res = await post(buildApp(appContext), {
        headers: withSecret,
        search,
      });
      expect(res.status, search).toBe(422);
    }
    expect(calls).toEqual([]);
  });

  test("sweeps nothing with a registry that has no topics", async () => {
    const res = await post(
      buildApp(
        createAppContext({
          outboxHandlerRegistry: new OutboxHandlerRegistry(),
        }),
      ),
      { headers: withSecret },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      claimed: 0,
      sent: 0,
      retrying: 0,
      failed: 0,
      cancelled: 0,
      lost: 0,
      recovered: 0,
      unreadable: 0,
    });
  });
});

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Writable } from "node:stream";
import { createLogger, noopLogger } from "@scarn/observability/logging";
import { HttpWorkSignal } from "@/tasks/task-run/infra/http-work-signal";

type ReceivedRequest = {
  method: string;
  path: string;
  authorization: string | null;
};

type LogLine = Record<string, unknown> & { level: number; msg: string };

const captureLogger = () => {
  const lines: LogLine[] = [];
  const dest = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(JSON.parse(chunk.toString("utf8")) as LogLine);
      callback();
    },
  });
  return { lines, logger: createLogger({ name: "test" }, dest) };
};

const delayed = (ms: number, response: () => Response) =>
  new Promise<Response>((resolve) => {
    setTimeout(() => {
      resolve(response());
    }, ms);
  });

describe("HttpWorkSignal", () => {
  const received: ReceivedRequest[] = [];
  let respond: (attempt: number) => Response | Promise<Response> = () =>
    Response.json({ notified: 1 });
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      fetch: (request) => {
        received.push({
          method: request.method,
          path: new URL(request.url).pathname,
          authorization: request.headers.get("authorization"),
        });
        return respond(received.length);
      },
    });
  });

  afterAll(async () => {
    await server.stop(true);
  });

  const signalFor = (
    url: string,
    options: { timeoutMs?: number; logger?: typeof noopLogger } = {},
  ) =>
    new HttpWorkSignal({
      url,
      notifySecret: "notify-secret",
      logger: options.logger ?? noopLogger,
      ...(options.timeoutMs === undefined
        ? {}
        : { timeoutMs: options.timeoutMs }),
    });

  const reset = (next: typeof respond) => {
    received.length = 0;
    respond = next;
  };

  test("posts to the project's notify URL with the bearer secret", async () => {
    reset(() => Response.json({ notified: 1 }));
    const { lines, logger } = captureLogger();

    await signalFor(`${server.url.origin}/`, { logger }).notify("project-1");

    expect(received).toEqual([
      {
        method: "POST",
        path: "/projects/project-1/notify",
        authorization: "Bearer notify-secret",
      },
    ]);
    expect(lines).toEqual([]);
  });

  test("retries a timed-out notify once and logs the recovery", async () => {
    reset((attempt) =>
      attempt === 1
        ? delayed(500, () => Response.json({ notified: 1 }))
        : Response.json({ notified: 1 }),
    );
    const { lines, logger } = captureLogger();

    await signalFor(server.url.origin, { timeoutMs: 50, logger }).notify(
      "project-1",
    );

    expect(received).toHaveLength(2);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 30,
      msg: "work-signal notify succeeded after retry",
      projectId: "project-1",
      attempts: 2,
      timeoutMs: 50,
      notified: 1,
    });
    expect(lines[0]?.["durationsMs"]).toHaveLength(2);
  });

  test("retries a 5xx response and warns with every attempt's duration", async () => {
    reset(() => new Response("boom", { status: 503 }));
    const { lines, logger } = captureLogger();

    await signalFor(server.url.origin, { logger }).notify("project-1");

    expect(received).toHaveLength(2);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 40,
      msg: "work-signal notify failed",
      projectId: "project-1",
      workSignalHost: server.url.host,
      attempts: 2,
      status: 503,
    });
    expect(lines[0]?.["durationsMs"]).toHaveLength(2);
  });

  test("does not retry a rejected secret", async () => {
    reset(() => new Response("unauthorized", { status: 401 }));
    const { lines, logger } = captureLogger();

    await signalFor(server.url.origin, { logger }).notify("project-1");

    expect(received).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: 40, attempts: 1, status: 401 });
  });

  test("gives up after two timeouts without waiting for the responses", async () => {
    reset(() => delayed(2000, () => new Response(null, { status: 200 })));
    const { lines, logger } = captureLogger();

    const startedAt = performance.now();
    await signalFor(server.url.origin, { timeoutMs: 50, logger }).notify(
      "project-1",
    );

    expect(performance.now() - startedAt).toBeLessThan(1000);
    expect(received).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      level: 40,
      msg: "work-signal notify failed",
      attempts: 2,
      err: { type: "DOMException" },
    });
  });

  test("swallows a refused connection", async () => {
    const closed = Bun.serve({ port: 0, fetch: () => new Response() });
    const url = closed.url.origin;
    await closed.stop(true);

    const startedAt = performance.now();
    await signalFor(url).notify("project-1");

    expect(performance.now() - startedAt).toBeLessThan(1000);
  });
  describe("readConnectedMachines", () => {
    const presenceSignal = (url: string, presenceTimeoutMs = 1000) =>
      new HttpWorkSignal({
        url,
        notifySecret: "notify-secret",
        logger: noopLogger,
        presenceTimeoutMs,
      });

    test("GETs the project's presence with the bearer secret", async () => {
      reset(() => Response.json({ machineIds: ["m-1", "m-2"] }));

      const read = await presenceSignal(
        server.url.origin,
      ).readConnectedMachines("project/1");

      expect(read).toEqual({ status: "ok", machineIds: ["m-1", "m-2"] });
      expect(received).toEqual([
        {
          method: "GET",
          path: "/internal/projects/project%2F1/presence",
          authorization: "Bearer notify-secret",
        },
      ]);
    });

    test("reads an error status as unavailable without retrying", async () => {
      reset(() => new Response("nope", { status: 503 }));

      const read = await presenceSignal(
        server.url.origin,
      ).readConnectedMachines("project-1");

      expect(read).toEqual({ status: "unavailable" });
      expect(received).toHaveLength(1);
    });

    test("reads a malformed body as unavailable", async () => {
      reset(() => Response.json({ machineIds: [1] }));

      const read = await presenceSignal(
        server.url.origin,
      ).readConnectedMachines("project-1");

      expect(read).toEqual({ status: "unavailable" });
    });

    test("reads a timeout as unavailable", async () => {
      reset(() => delayed(200, () => Response.json({ machineIds: [] })));

      const read = await presenceSignal(
        server.url.origin,
        20,
      ).readConnectedMachines("project-1");

      expect(read).toEqual({ status: "unavailable" });
    });
  });
});

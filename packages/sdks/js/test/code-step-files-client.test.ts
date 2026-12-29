import { GRANT } from "../src/brands";
import { describe, expect, test } from "bun:test";
import {
  STEP_BRIDGE_FILES_DELETE_PATH,
  STEP_BRIDGE_FILES_IF_REVISION_HEADER,
  STEP_BRIDGE_FILES_LIST_PATH,
  STEP_BRIDGE_FILES_MOVE_PATH,
  STEP_BRIDGE_FILES_PATH_HEADER,
  STEP_BRIDGE_FILES_READ_PATH,
  STEP_BRIDGE_FILES_STAT_PATH,
  STEP_BRIDGE_FILES_WRITE_PATH,
  STEP_BRIDGE_TOKEN_ENV,
  STEP_BRIDGE_URL_ENV,
} from "../src/contracts/step-bridge";
import {
  createCodeStepFilesClient,
  Features,
  FilesError,
  isStepError,
  z,
  type FilesBridgeFetch,
} from "../src/steps";

async function failure(promise: Promise<unknown>): Promise<FilesError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof FilesError) return error;
    throw error;
  }
  throw new Error("expected the call to fail");
}

const ENV = {
  [STEP_BRIDGE_URL_ENV]: "http://host.docker.internal:4555/",
  [STEP_BRIDGE_TOKEN_ENV]: "secret-token",
};

type Recorded = { url: string; init: RequestInit };

function fakeFetch(respond: (call: Recorded) => Response): {
  fetch: FilesBridgeFetch;
  calls: Recorded[];
} {
  const calls: Recorded[] = [];
  return {
    calls,
    fetch: (url, init) => {
      const call = { url, init };
      calls.push(call);
      return Promise.resolve(respond(call));
    },
  };
}

function sentJson(call: Recorded | undefined): unknown {
  if (typeof call?.init.body !== "string") {
    throw new Error("expected a JSON body");
  }
  return JSON.parse(call.init.body);
}

const headersOf = (call: Recorded | undefined) =>
  (call?.init.headers ?? {}) as Record<string, string>;

const json = (body: object, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const file = {
  id: "0193c0de-0000-7000-8000-000000000001",
  path: "/reports/weekly/latest.html",
  name: "latest.html",
  revision: 3,
  sizeBytes: 5,
  contentType: "text/html",
  kind: "generic",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-02T00:00:00.000Z",
  updatedByUserId: null,
  updatedByTaskRunId: "0193c0de-0000-7000-8000-000000000002",
};

const deleteGrants = [Features.files.delete({ path: "/reports" })[GRANT]];
const readGrants = [Features.files.read({ path: "/reports" })[GRANT]];
const writeGrants = [Features.files.write({ path: "/reports" })[GRANT]];

describe("createCodeStepFilesClient", () => {
  test("list posts the folder and options with the run's token", async () => {
    const page = {
      items: [
        {
          type: "folder",
          name: "weekly",
          path: "/reports/weekly",
          updatedAt: "2026-12-02T00:00:00.000Z",
          fileCount: 1,
          sizeBytes: 5,
        },
        { type: "file", ...file, path: "/reports/a.html", name: "a.html" },
      ],
      nextAfter: {
        type: "file" as const,
        name: "a.html",
        updatedAt: file.updatedAt,
      },
    };
    const { fetch, calls } = fakeFetch(() => json(page));
    const files = createCodeStepFilesClient(readGrants, { env: ENV, fetch });

    const result = await files.list("/reports", { sort: "modified", limit: 2 });
    expect(result.items.map((item) => item.type)).toEqual(["folder", "file"]);
    expect(result.nextAfter).toEqual(page.nextAfter);
    expect(calls[0]?.url).toBe(
      `http://host.docker.internal:4555${STEP_BRIDGE_FILES_LIST_PATH}`,
    );
    expect(calls[0]?.init.method).toBe("POST");
    expect(headersOf(calls[0])["authorization"]).toBe("Bearer secret-token");
    expect(sentJson(calls[0])).toEqual({
      folder: "/reports",
      sort: "modified",
      limit: 2,
    });
  });

  test("stat returns the file, or null when there is none", async () => {
    let status = 200;
    const { fetch, calls } = fakeFetch(() =>
      status === 200
        ? json(file)
        : json({ code: "FILES_NOT_FOUND", message: "No file" }, 404),
    );
    const files = createCodeStepFilesClient(readGrants, { env: ENV, fetch });
    expect((await files.stat(file.path))?.revision).toBe(3);
    expect(calls[0]?.url.endsWith(STEP_BRIDGE_FILES_STAT_PATH)).toBe(true);
    expect(sentJson(calls[0])).toEqual({ path: file.path });
    status = 404;
    expect(await files.stat("/reports/missing.html")).toBeNull();
  });

  test("read returns the bytes; readText and readJson decode them", async () => {
    const { fetch, calls } = fakeFetch(
      () =>
        new Response('{"count":2,"name":"é"}', {
          headers: { "content-type": "application/json" },
        }),
    );
    const files = createCodeStepFilesClient(readGrants, { env: ENV, fetch });
    const bytes = await files.read("/reports/a.json");
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.byteLength).toBe(23);
    expect(await files.readText("/reports/a.json")).toBe(
      '{"count":2,"name":"é"}',
    );
    expect(await files.readJson("/reports/a.json")).toEqual({
      count: 2,
      name: "é",
    });
    const typed = await files.readJson(
      "/reports/a.json",
      z.object({ count: z.number() }),
    );
    expect(typed.count).toBe(2);
    expect(calls[0]?.url.endsWith(STEP_BRIDGE_FILES_READ_PATH)).toBe(true);
    expect(sentJson(calls[0])).toEqual({ path: "/reports/a.json" });

    const mismatch = await failure(
      files.readJson("/reports/a.json", z.object({ count: z.string() })),
    );
    expect(mismatch.code).toBe("FILES_INVALID_ARGUMENTS");
  });

  test("write sends the raw bytes with the path, revision and type in headers", async () => {
    const { fetch, calls } = fakeFetch(() => json(file));
    const files = createCodeStepFilesClient(writeGrants, { env: ENV, fetch });

    const written = await files.write("/reports/a b.html", "héllo", {
      contentType: "text/html",
      ifRevision: 0,
    });
    expect(written.revision).toBe(3);
    const call = calls[0];
    expect(call?.url.endsWith(STEP_BRIDGE_FILES_WRITE_PATH)).toBe(true);
    const headers = headersOf(call);
    expect(headers[STEP_BRIDGE_FILES_PATH_HEADER]).toBe(
      "%2Freports%2Fa%20b.html",
    );
    expect(headers[STEP_BRIDGE_FILES_IF_REVISION_HEADER]).toBe("0");
    expect(headers["content-type"]).toBe("text/html");
    expect(headers["authorization"]).toBe("Bearer secret-token");
    expect(call?.init.body).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(call?.init.body as Uint8Array)).toBe(
      "héllo",
    );

    await files.write("/reports/b.bin", new Uint8Array([1, 2, 3]).buffer);
    const second = headersOf(calls[1]);
    expect(second[STEP_BRIDGE_FILES_IF_REVISION_HEADER]).toBeUndefined();
    expect(second["content-type"]).toBeUndefined();
    expect((calls[1]?.init.body as Uint8Array).byteLength).toBe(3);

    await files.write("/reports/c.txt", new Blob(["blob"]));
    expect((calls[2]?.init.body as Uint8Array).byteLength).toBe(4);
  });

  test("move and delete post JSON", async () => {
    const { fetch, calls } = fakeFetch((call) =>
      call.url.endsWith(STEP_BRIDGE_FILES_MOVE_PATH)
        ? json({
            moved: [{ id: file.id, from: "/reports/a", to: "/reports/b" }],
          })
        : json({ deleted: ["/reports/b"], bytesFreed: 5 }),
    );
    const files = createCodeStepFilesClient(deleteGrants, { env: ENV, fetch });
    expect((await files.move("/reports/a", "/reports/b")).moved).toHaveLength(
      1,
    );
    expect(sentJson(calls[0])).toEqual({
      from: "/reports/a",
      to: "/reports/b",
    });
    expect(await files.delete("/reports/b", { ifRevision: 2 })).toEqual({
      deleted: ["/reports/b"],
      bytesFreed: 5,
    });
    expect(calls[1]?.url.endsWith(STEP_BRIDGE_FILES_DELETE_PATH)).toBe(true);
    expect(sentJson(calls[1])).toEqual({
      paths: ["/reports/b"],
      ifRevision: 2,
    });
    await files.delete(["/reports/x", "/reports/y"]);
    expect(sentJson(calls[2])).toEqual({ paths: ["/reports/x", "/reports/y"] });
  });

  test("a refusal throws FilesError with the API's code and limits", async () => {
    const { fetch } = fakeFetch(() =>
      json(
        {
          code: "FILES_ALREADY_EXISTS",
          message: 'A file already exists at "/reports/a.html"',
          meta: { path: "/reports/a.html" },
        },
        409,
      ),
    );
    const files = createCodeStepFilesClient(writeGrants, { env: ENV, fetch });
    const error = await failure(files.write("/reports/a.html", "x"));
    expect(isStepError(error)).toBe(true);
    expect(error.code).toBe("FILES_ALREADY_EXISTS");
    expect(error.message).toContain("already exists");

    const full = createCodeStepFilesClient(writeGrants, {
      env: ENV,
      fetch: () =>
        Promise.resolve(
          json(
            {
              code: "FILES_PROJECT_FULL",
              message: "Full",
              meta: { current: 10, limit: 10 },
            },
            409,
          ),
        ),
    });
    const fullError = await failure(full.write("/reports/b.html", "x"));
    expect(fullError.current).toBe(10);
    expect(fullError.limit).toBe(10);

    const limited = createCodeStepFilesClient(readGrants, {
      env: ENV,
      fetch: () =>
        Promise.resolve(
          json(
            {
              error: "Too many",
              code: "FILES_RUN_CALL_LIMIT",
              meta: { limit: 2000 },
            },
            429,
          ),
        ),
    });
    const limitError = await failure(limited.read("/reports/a.html"));
    expect(limitError.code).toBe("FILES_RUN_CALL_LIMIT");
    expect(limitError.limit).toBe(2000);
    expect(limitError.current).toBeUndefined();
  });

  test("an unreachable bridge or an uncoded error is FILES_UNAVAILABLE", async () => {
    const down = createCodeStepFilesClient(readGrants, {
      env: ENV,
      fetch: () => Promise.reject(new Error("ECONNREFUSED")),
    });
    expect((await failure(down.read("/reports/a"))).code).toBe(
      "FILES_UNAVAILABLE",
    );

    const { fetch } = fakeFetch(() => new Response("nope", { status: 401 }));
    const rejected = createCodeStepFilesClient(readGrants, { env: ENV, fetch });
    const error = await failure(rejected.read("/reports/a"));
    expect(error.code).toBe("FILES_UNAVAILABLE");
    expect(error.message).toContain("rejected this run's token");

    const tooBig = createCodeStepFilesClient(writeGrants, {
      env: ENV,
      fetch: () => Promise.resolve(new Response("", { status: 413 })),
    });
    expect((await failure(tooBig.write("/reports/a", "x"))).code).toBe(
      "FILES_FILE_TOO_LARGE",
    );
  });

  test("without the bridge env, calls throw FILES_UNAVAILABLE without fetching", async () => {
    const { fetch, calls } = fakeFetch(() => json(file));
    const files = createCodeStepFilesClient(readGrants, { env: {}, fetch });
    const error = await failure(files.stat("/reports/a"));
    expect(error.code).toBe("FILES_UNAVAILABLE");
    expect(error.message).toContain("createFakeFiles");
    expect(calls).toHaveLength(0);
  });

  test("invalid arguments are refused before sending", async () => {
    const { fetch, calls } = fakeFetch(() => json(file));
    const files = createCodeStepFilesClient(deleteGrants, { env: ENV, fetch });
    expect((await failure(files.read("reports/a"))).code).toBe(
      "FILES_INVALID_PATH",
    );
    expect((await failure(files.write("/reports/../a", "x"))).code).toBe(
      "FILES_INVALID_PATH",
    );
    expect((await failure(files.list("/reports", { limit: 500 }))).code).toBe(
      "FILES_INVALID_ARGUMENTS",
    );
    expect(
      (
        await failure(
          files.delete(["/reports/a", "/reports/b"], { ifRevision: 1 }),
        )
      ).code,
    ).toBe("FILES_INVALID_ARGUMENTS");
    expect(
      (await failure(files.write("/reports/a", "x", { ifRevision: -1 }))).code,
    ).toBe("FILES_INVALID_ARGUMENTS");
    expect(calls).toHaveLength(0);
  });

  test("a write over 100 MiB is refused before sending", async () => {
    const { fetch, calls } = fakeFetch(() => json(file));
    const files = createCodeStepFilesClient(writeGrants, { env: ENV, fetch });
    const error = await failure(
      files.write("/reports/big.bin", new Uint8Array(100 * 1024 * 1024 + 1)),
    );
    expect(error.code).toBe("FILES_FILE_TOO_LARGE");
    expect(error.limit).toBe(100 * 1024 * 1024);
    expect(calls).toHaveLength(0);
  });

  test("the client has only the methods its grants allow", () => {
    const methods = (grants: Parameters<typeof createCodeStepFilesClient>[0]) =>
      Object.keys(createCodeStepFilesClient(grants, { env: ENV })).sort();
    expect(methods(readGrants)).toEqual([
      "list",
      "read",
      "readJson",
      "readText",
      "stat",
    ]);
    expect(methods(writeGrants)).toEqual([
      "list",
      "read",
      "readJson",
      "readText",
      "stat",
      "write",
    ]);
    expect(methods(deleteGrants)).toEqual([
      "delete",
      "list",
      "move",
      "read",
      "readJson",
      "readText",
      "stat",
      "write",
    ]);
  });
});

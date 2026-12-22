/**
 * Unit tests for the step bridge's JSON `/files/*` routes and `/files/read`
 * (`FilesBridge` behind the step bridge server) over real HTTP on
 * loopback: forwarding with the claim token, the list cursor translation,
 * relayed answers and refusals, the streamed read, and the SDK's
 * `context.files` reading the answers.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  STEP_BRIDGE_FILES_DELETE_PATH,
  STEP_BRIDGE_FILES_LIST_PATH,
  STEP_BRIDGE_FILES_MOVE_PATH,
  STEP_BRIDGE_FILES_READ_PATH,
  STEP_BRIDGE_FILES_STAT_PATH,
  STEP_BRIDGE_FILES_WRITE_PATH,
} from "@scarn/sdk/contracts/step-bridge";
import { FilesError } from "@scarn/sdk/definitions/steps";
import {
  CLAIM_TOKEN,
  CURSOR,
  ENCODED_CURSOR,
  expectLogLines,
  FILE,
  filesClient,
  postJson,
  refusal,
  startFilesBridge,
  stopFilesBridge,
  TASK_RUN_ID,
  write,
} from "./helpers/files-bridge-harness";

afterEach(stopFilesBridge);

describe("step bridge files JSON routes", () => {
  test("list forwards with the claim token and turns the API's opaque cursor into an object both ways", async () => {
    const { baseUrl, api } = await startFilesBridge();

    const response = await postJson(baseUrl, STEP_BRIDGE_FILES_LIST_PATH, {
      folder: "/reports",
      after: CURSOR,
      limit: 1,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      items: [{ type: "file", ...FILE }],
      nextAfter: CURSOR,
    });
    expect(api.listTaskRunFiles).toHaveBeenCalledWith({
      taskRunId: TASK_RUN_ID,
      claimToken: CLAIM_TOKEN,
      folder: "/reports",
      after: ENCODED_CURSOR,
      limit: 1,
    });
  });

  test("stat, move and delete relay the API's body", async () => {
    const { baseUrl, api, logger } = await startFilesBridge();

    expect(
      await (
        await postJson(baseUrl, STEP_BRIDGE_FILES_STAT_PATH, {
          path: FILE.path,
        })
      ).json(),
    ).toEqual(FILE);
    expect(
      await (
        await postJson(baseUrl, STEP_BRIDGE_FILES_MOVE_PATH, {
          from: "/reports/a.csv",
          to: "/reports/b.csv",
        })
      ).json(),
    ).toEqual({
      moved: [{ id: FILE.id, from: "/reports/a.csv", to: "/reports/b.csv" }],
    });
    expect(
      await (
        await postJson(baseUrl, STEP_BRIDGE_FILES_DELETE_PATH, {
          paths: [FILE.path],
          ifRevision: 2,
        })
      ).json(),
    ).toEqual({ deleted: [FILE.path], bytesFreed: 5 });
    expect(api.deleteTaskRunFiles).toHaveBeenCalledWith({
      taskRunId: TASK_RUN_ID,
      claimToken: CLAIM_TOKEN,
      paths: [FILE.path],
      ifRevision: 2,
    });
    expectLogLines(logger, [
      /^files: stat \/reports\/a\.csv \(found\) in /,
      /^files: move .* \(1 moved\) in /,
      /^files: delete 1 paths \(1 deleted\) in /,
    ]);
  });

  test("a refusal keeps the API's status, code and meta, and the SDK reads them", async () => {
    const { baseUrl } = await startFilesBridge({
      stat: refusal(422, "FILES_GRANT_MISSING", { path: "/secret" }),
      delete: refusal(429, "FILES_RUN_CALL_LIMIT", { limit: 2000 }),
    });

    const response = await postJson(baseUrl, STEP_BRIDGE_FILES_STAT_PATH, {
      path: "/secret",
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: "refused FILES_GRANT_MISSING",
      code: "FILES_GRANT_MISSING",
      meta: { path: "/secret" },
    });

    let error: Error | undefined;
    try {
      await filesClient(baseUrl).delete("/reports/a.csv");
    } catch (caught) {
      error = caught as Error;
    }
    expect(error).toBeInstanceOf(FilesError);
    expect(error).toMatchObject({ code: "FILES_RUN_CALL_LIMIT", limit: 2000 });
  });

  test("a malformed body is 400, an unknown files path 404, and no files bridge 502", async () => {
    const { baseUrl } = await startFilesBridge();
    expect(
      (await postJson(baseUrl, STEP_BRIDGE_FILES_STAT_PATH, { path: "" }))
        .status,
    ).toBe(400);
    expect((await postJson(baseUrl, "/files/nope", {})).status).toBe(404);

    const bare = await startFilesBridge({}, { withFiles: false });
    for (const route of [
      STEP_BRIDGE_FILES_LIST_PATH,
      STEP_BRIDGE_FILES_READ_PATH,
    ]) {
      const response = await postJson(bare.baseUrl, route, {
        folder: "/reports",
        path: "/reports/a.csv",
      });
      expect(response.status).toBe(502);
    }
    expect((await write(bare.baseUrl, "hello")).status).toBe(502);
  });

  test("an unauthorized files call is 401 and never reaches the API", async () => {
    const { baseUrl, api } = await startFilesBridge();
    const response = await fetch(`${baseUrl}${STEP_BRIDGE_FILES_WRITE_PATH}`, {
      method: "POST",
      headers: { authorization: "Bearer wrong" },
      body: "hello",
    });
    expect(response.status).toBe(401);
    expect(api.createTaskRunFileUpload).not.toHaveBeenCalled();
  });
});

describe("step bridge files read", () => {
  test("streams the object back with the file's content type and length", async () => {
    const bytes = new TextEncoder().encode("a,b\n1,2\n");
    const { baseUrl, api, logger } = await startFilesBridge(
      {},
      { objects: new Map([["/obj/a", bytes]]) },
    );

    const response = await postJson(baseUrl, STEP_BRIDGE_FILES_READ_PATH, {
      path: FILE.path,
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv");
    expect(response.headers.get("content-length")).toBe(
      String(bytes.byteLength),
    );
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    expect(api.getTaskRunFileDownloadUrl).toHaveBeenCalledWith({
      taskRunId: TASK_RUN_ID,
      claimToken: CLAIM_TOKEN,
      path: FILE.path,
    });
    expectLogLines(logger, [/^files: read \/reports\/a\.csv \(8 bytes\) in /]);
    expect(await filesClient(baseUrl).readText(FILE.path)).toBe("a,b\n1,2\n");
  });

  test("a missing file is the API's 404, which the SDK's stat turns into null", async () => {
    const { baseUrl } = await startFilesBridge({
      downloadUrl: refusal(404, "FILES_NOT_FOUND"),
      stat: refusal(404, "FILES_NOT_FOUND"),
    });

    const response = await postJson(baseUrl, STEP_BRIDGE_FILES_READ_PATH, {
      path: "/reports/gone.csv",
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "FILES_NOT_FOUND" });
    expect(await filesClient(baseUrl).stat("/reports/gone.csv")).toBeNull();
  });

  test("storage that can't serve the object is 502", async () => {
    const { baseUrl } = await startFilesBridge();
    const response = await postJson(baseUrl, STEP_BRIDGE_FILES_READ_PATH, {
      path: FILE.path,
    });
    expect(response.status).toBe(502);
  });
});

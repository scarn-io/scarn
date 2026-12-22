/**
 * Unit tests for the step bridge's `/files/write` (`FilesBridge` behind
 * the step bridge server) over real HTTP on loopback, with a loopback
 * stand-in for object storage: the 411/413/400 refusals before the API is
 * called, the upload's start, PUT and record, temp-file cleanup, and that a
 * 100 MiB body streams to disk rather than being held in memory.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import {
  STEP_BRIDGE_FILES_IF_REVISION_HEADER,
  STEP_BRIDGE_FILES_PATH_HEADER,
  STEP_BRIDGE_FILES_WRITE_PATH,
} from "@scarn/sdk/contracts/step-bridge";
import { PROJECT_FILE_LIMITS } from "@scarn/sdk/definitions/steps/files-limits";
import {
  CLAIM_TOKEN,
  expectLogLines,
  FILE,
  generated,
  MiB,
  refusal,
  startFilesBridge,
  stopFilesBridge,
  TASK_RUN_ID,
  TOKEN,
  UPLOAD_ID,
  write,
} from "./helpers/files-bridge-harness";

afterEach(stopFilesBridge);

describe("step bridge files write", () => {
  test("starts the upload, PUTs the exact bytes with their length, records it and cleans up", async () => {
    const { baseUrl, api, store, tempDir, logger } = await startFilesBridge();

    const response = await write(baseUrl, "hello", {
      "content-type": "text/csv",
      [STEP_BRIDGE_FILES_IF_REVISION_HEADER]: "2",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ...FILE, sizeBytes: 5 });
    expect(api.createTaskRunFileUpload).toHaveBeenCalledWith({
      taskRunId: TASK_RUN_ID,
      claimToken: CLAIM_TOKEN,
      path: "/reports/a b.csv",
      sizeBytes: 5,
      contentType: "text/csv",
      ifRevision: 2,
    });
    expect(store.puts).toHaveLength(1);
    expect(store.puts[0]?.size).toBe(5);
    expect(store.puts[0]?.headers.get("content-length")).toBe("5");
    expect(store.puts[0]?.headers.get("content-type")).toBe("text/csv");
    expect(store.puts[0]?.headers.get("transfer-encoding")).toBeNull();
    expect(new TextDecoder().decode(store.objects.get("/obj/upload"))).toBe(
      "hello",
    );
    expect(api.recordTaskRunFileUpload).toHaveBeenCalledWith({
      taskRunId: TASK_RUN_ID,
      claimToken: CLAIM_TOKEN,
      uploadId: UPLOAD_ID,
      sizeBytes: 5,
    });
    expect(await readdir(tempDir)).toEqual([]);
    expectLogLines(logger, [
      /^files: write \/reports\/a b\.csv \(5 bytes\) in /,
    ]);
  });

  test("without a content-type the PUT carries none, so the API infers it from the path", async () => {
    const { baseUrl, api, store } = await startFilesBridge();

    const response = await write(baseUrl, new Uint8Array([1, 2, 3]));

    expect(response.status).toBe(200);
    expect(api.createTaskRunFileUpload.mock.calls[0]?.[0]).not.toHaveProperty(
      "contentType",
    );
    expect(store.puts[0]?.headers.get("content-type")).toBeNull();
  });

  test("a refused upload answers with the API's status before any byte is stored", async () => {
    const { baseUrl, api, store } = await startFilesBridge({
      createUpload: refusal(409, "FILES_ALREADY_EXISTS", {
        path: "/reports/a b.csv",
      }),
    });

    const response = await write(baseUrl, new Uint8Array(2 * MiB));

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: "FILES_ALREADY_EXISTS",
    });
    expect(store.puts).toHaveLength(0);
    expect(api.recordTaskRunFileUpload).not.toHaveBeenCalled();
  });

  test("a body over the file limit gets 413 before the API is called", async () => {
    const { baseUrl, api } = await startFilesBridge();
    const declared = PROJECT_FILE_LIMITS.maxFileSizeBytes + 1;

    const response = await write(baseUrl, generated(declared), {
      "content-length": String(declared),
    });

    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({
      code: "FILES_FILE_TOO_LARGE",
      meta: { limit: PROJECT_FILE_LIMITS.maxFileSizeBytes },
    });
    expect(api.createTaskRunFileUpload).not.toHaveBeenCalled();
  });

  test("a chunked body without a content-length gets 411", async () => {
    const { baseUrl, api } = await startFilesBridge();

    const response = await write(baseUrl, generated(1024));

    expect(response.status).toBe(411);
    expect(api.createTaskRunFileUpload).not.toHaveBeenCalled();
  });

  test("a missing or undecodable path header is 400", async () => {
    const { baseUrl } = await startFilesBridge();
    const noPath = await fetch(`${baseUrl}${STEP_BRIDGE_FILES_WRITE_PATH}`, {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}` },
      body: "x",
    });
    expect(noPath.status).toBe(400);
    expect(
      (await write(baseUrl, "x", { [STEP_BRIDGE_FILES_PATH_HEADER]: "%E0%A4" }))
        .status,
    ).toBe(400);
    expect(
      (
        await write(baseUrl, "x", {
          [STEP_BRIDGE_FILES_IF_REVISION_HEADER]: "-1",
        })
      ).status,
    ).toBe(400);
  });

  test("a storage failure is 502, nothing is recorded and the temp file is gone", async () => {
    const { baseUrl, api, tempDir } = await startFilesBridge({
      createUpload: () => ({
        status: 200,
        body: {
          uploadId: UPLOAD_ID,
          uploadUrl: "http://127.0.0.1:1/unreachable",
          expiresInSeconds: 60,
        },
      }),
    });

    const response = await write(baseUrl, "hello");

    expect(response.status).toBe(502);
    expect(api.recordTaskRunFileUpload).not.toHaveBeenCalled();
    expect(await readdir(tempDir)).toEqual([]);
  });

  test("a size mismatch at record is relayed as the API's 422", async () => {
    const { baseUrl } = await startFilesBridge({
      record: refusal(422, "FILES_SIZE_MISMATCH"),
    });
    const response = await write(baseUrl, "hello");
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "FILES_SIZE_MISMATCH",
    });
  });

  test("a 100 MiB body streams to disk without the bridge holding it in memory", async () => {
    const size = PROJECT_FILE_LIMITS.maxFileSizeBytes;
    const { baseUrl, store, tempDir } = await startFilesBridge();
    let spoolSeenMidStream = false;
    let peakHeapGrowth = 0;
    Bun.gc(true);
    const heapBefore = process.memoryUsage().heapUsed;
    const body = generated(size, (sent) => {
      if (sent === 64 * MiB) {
        void readdir(tempDir).then((entries) => {
          if (entries.length > 0) spoolSeenMidStream = true;
        });
      }
      if (sent % (8 * MiB) === 0) {
        peakHeapGrowth = Math.max(
          peakHeapGrowth,
          process.memoryUsage().heapUsed - heapBefore,
        );
      }
    });

    const response = await write(baseUrl, body, {
      "content-length": String(size),
    });

    expect(response.status).toBe(200);
    expect(store.puts[0]?.size).toBe(size);
    expect(store.puts[0]?.headers.get("content-length")).toBe(String(size));
    expect(spoolSeenMidStream).toBe(true);
    expect(peakHeapGrowth).toBeLessThan(32 * MiB);
    expect(await readdir(tempDir)).toEqual([]);
  }, 60_000);
});

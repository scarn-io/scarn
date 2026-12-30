import { beforeAll, describe, expect, test } from "bun:test";
import { PLAN_LIMITS_CONFIG } from "@/billing/plan/domain/plan-limits";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { PROJECT_FILE_LIMITS } from "@/files/project-file/contracts/project-file-limits";
import { getDb } from "@/lib/db";
import { projectMemberships } from "@/lib/db/schema";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import { movableClock } from "./project-file-test-support";
import {
  createFilesRoutesHarness,
  FILES_ROUTES_BASE_URL as baseUrl,
  type Headers,
  type Reply,
} from "./project-file-routes-test-support";

const FREE_STORAGE_CAP = PLAN_LIMITS_CONFIG.free.maxStorageBytes;
const FREE_FILE_CAP = PLAN_LIMITS_CONFIG.free.maxProjectFilesPerProject;

/**
 * The project Files HTTP routes, called as a person: writes through an
 * upload, reads, listing with opaque cursors, moves, deletes, usage, and
 * the status each Files refusal reaches the response with.
 */
describe("project files routes", () => {
  const { clock } = movableClock(new Date("2031-09-01T00:00:00.000Z"));
  const harness = createFilesRoutesHarness(clock);
  const { call, newOwnerProject, fill } = harness;

  let projectId: UuidV7;
  let owner: Headers;

  const filesUrl = (suffix = "", id = projectId) =>
    `${baseUrl}/projects/${id}/files${suffix}`;

  const startUpload = (
    path: string,
    sizeBytes: number,
    extra: Record<string, unknown> = {},
    id = projectId,
    headers = owner,
  ) =>
    call("POST", filesUrl("/uploads", id), headers, {
      path,
      sizeBytes,
      ...extra,
    });

  const write = async (
    path: string,
    body: string,
    extra: Record<string, unknown> = {},
  ): Promise<Reply> => {
    const size = new TextEncoder().encode(body).byteLength;
    const upload = await startUpload(path, size, extra);
    if (upload.status !== 200) {
      return upload;
    }
    await harness.putToUploadUrl(upload.body["uploadUrl"] as string, body);
    return await call(
      "POST",
      filesUrl(`/uploads/${String(upload.body["uploadId"])}/record`),
      owner,
      { sizeBytes: size },
    );
  };

  beforeAll(async () => {
    const setup = await newOwnerProject("main", "unlimited");
    projectId = setup.projectId;
    owner = setup.headers;
  });

  test("writes a file through an upload, then reads, downloads, moves and deletes it", async () => {
    const written = await write("/docs/q4 report.md", "# Q4");
    expect(written.status).toBe(200);
    expect(written.body).toMatchObject({
      path: "/docs/q4 report.md",
      name: "q4 report.md",
      revision: 1,
      sizeBytes: 4,
    });

    const item = await call(
      "GET",
      `${filesUrl("/item")}?path=${encodeURIComponent("/docs/q4 report.md")}`,
      owner,
    );
    expect(item.status).toBe(200);
    expect(item.body).toMatchObject({ id: written.body["id"], revision: 1 });

    const byId = await call(
      "GET",
      `${filesUrl("/item")}?id=${String(written.body["id"])}`,
      owner,
    );
    expect(byId.body).toMatchObject({ path: "/docs/q4 report.md" });

    const download = await call(
      "GET",
      `${filesUrl("/download-url")}?path=${encodeURIComponent("/docs/q4 report.md")}`,
      owner,
    );
    expect(download.status).toBe(200);
    expect(download.body["url"]).toStartWith("https://store.test/get/");

    const moved = await call("POST", filesUrl("/moves"), owner, {
      from: "/docs",
      to: "/archive/docs",
    });
    expect(moved.status).toBe(200);
    expect(moved.body).toEqual({
      moved: [
        {
          id: written.body["id"],
          from: "/docs/q4 report.md",
          to: "/archive/docs/q4 report.md",
        },
      ],
    });

    const deleted = await call("POST", filesUrl("/deletes"), owner, {
      paths: ["/archive/docs/q4 report.md", "/nothing.txt"],
    });
    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({
      deleted: ["/archive/docs/q4 report.md"],
      bytesFreed: 4,
    });
  });

  test("lists a folder in pages with an opaque nextAfter", async () => {
    const folder = `/list-${crypto.randomUUID().slice(0, 8)}`;
    for (const name of ["a.txt", "b.txt", "c.txt"]) {
      expect((await write(`${folder}/${name}`, name)).status).toBe(200);
    }
    expect((await write(`${folder}/sub/d.txt`, "d")).status).toBe(200);

    const first = await call(
      "GET",
      `${filesUrl()}?folder=${encodeURIComponent(folder)}&limit=2`,
      owner,
    );
    expect(first.status).toBe(200);
    expect(
      (first.body["items"] as { type: string; name: string }[]).map(
        (item) => `${item.type}:${item.name}`,
      ),
    ).toEqual(["folder:sub", "file:a.txt"]);
    const nextAfter = first.body["nextAfter"];
    expect(typeof nextAfter).toBe("string");
    expect(nextAfter as string).toMatch(/^[A-Za-z0-9_-]+$/);

    const second = await call(
      "GET",
      `${filesUrl()}?folder=${encodeURIComponent(folder)}&limit=2&after=${String(nextAfter)}`,
      owner,
    );
    expect(
      (second.body["items"] as { name: string }[]).map((item) => item.name),
    ).toEqual(["b.txt", "c.txt"]);

    const filtered = await call(
      "GET",
      `${filesUrl()}?folder=${encodeURIComponent(folder)}&q=C`,
      owner,
    );
    expect(
      (filtered.body["items"] as { name: string }[]).map((item) => item.name),
    ).toEqual(["c.txt"]);

    const badCursor = await call(
      "GET",
      `${filesUrl()}?after=not!base64`,
      owner,
    );
    expect(badCursor.status).toBe(422);
    expect(badCursor.body).toMatchObject({ code: "FILES_INVALID_CURSOR" });

    const wrongShape = await call(
      "GET",
      `${filesUrl()}?after=${Buffer.from("{}").toString("base64url")}`,
      owner,
    );
    expect(wrongShape.body).toMatchObject({ code: "FILES_INVALID_CURSOR" });
  });

  test("invalid and reserved paths are refused with 422", async () => {
    const invalid = await startUpload("relative.txt", 1);
    expect(invalid.status).toBe(422);
    expect(invalid.body).toMatchObject({
      code: "FILES_INVALID_PATH",
      meta: { path: "relative.txt" },
    });

    const reserved = await startUpload("/runs/x.txt", 1);
    expect(reserved.status).toBe(422);
    expect(reserved.body).toMatchObject({ code: "FILES_RESERVED_PATH" });

    const intoRuns = await call("POST", filesUrl("/moves"), owner, {
      from: "/anything.txt",
      to: "/runs/anything.txt",
    });
    expect(intoRuns.status).toBe(422);
    expect(intoRuns.body).toMatchObject({ code: "FILES_RESERVED_PATH" });
  });

  test("a missing file, folder or upload is 404", async () => {
    const item = await call(
      "GET",
      `${filesUrl("/item")}?path=/missing.txt`,
      owner,
    );
    expect(item.status).toBe(404);
    expect(item.body).toMatchObject({
      code: "FILES_NOT_FOUND",
      meta: { path: "/missing.txt" },
    });

    const moved = await call("POST", filesUrl("/moves"), owner, {
      from: "/missing",
      to: "/elsewhere",
    });
    expect(moved.status).toBe(404);
    expect(moved.body).toMatchObject({ code: "FILES_NOT_FOUND" });

    const uploadId = "01900000-0000-7000-8000-000000000000";
    const record = await call(
      "POST",
      filesUrl(`/uploads/${uploadId}/record`),
      owner,
      { sizeBytes: 1 },
    );
    expect(record.status).toBe(404);
    expect(record.body).toMatchObject({ code: "FILES_UPLOAD_NOT_FOUND" });
  });

  test("ifRevision mismatches and moves onto a file are 409", async () => {
    const path = `/rev-${crypto.randomUUID().slice(0, 8)}.txt`;
    expect((await write(path, "one", { ifRevision: 0 })).status).toBe(200);

    const createAgain = await startUpload(path, 3, { ifRevision: 0 });
    expect(createAgain.status).toBe(409);
    expect(createAgain.body).toMatchObject({
      code: "FILES_REVISION_CONFLICT",
      meta: { path, expected: 0, actual: 1 },
    });

    const staleDelete = await call("POST", filesUrl("/deletes"), owner, {
      paths: [path],
      ifRevision: 4,
    });
    expect(staleDelete.status).toBe(409);
    expect(staleDelete.body).toMatchObject({ code: "FILES_REVISION_CONFLICT" });

    const other = `/other-${crypto.randomUUID().slice(0, 8)}.txt`;
    expect((await write(other, "two")).status).toBe(200);
    const onto = await call("POST", filesUrl("/moves"), owner, {
      from: other,
      to: path,
    });
    expect(onto.status).toBe(409);
    expect(onto.body).toMatchObject({ code: "FILES_ALREADY_EXISTS" });
  });

  test("an oversized file is 413 and a short upload 422", async () => {
    const tooLarge = await startUpload(
      "/huge.bin",
      PROJECT_FILE_LIMITS.maxFileSizeBytes + 1,
    );
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.body).toMatchObject({
      code: "FILES_FILE_TOO_LARGE",
      meta: { limit: PROJECT_FILE_LIMITS.maxFileSizeBytes },
    });

    const upload = await startUpload("/short.txt", 10);
    await harness.putToUploadUrl(upload.body["uploadUrl"] as string, "abc");
    const recorded = await call(
      "POST",
      filesUrl(`/uploads/${String(upload.body["uploadId"])}/record`),
      owner,
      { sizeBytes: 10 },
    );
    expect(recorded.status).toBe(422);
    expect(recorded.body).toMatchObject({
      code: "FILES_SIZE_MISMATCH",
      meta: { expected: 10, actual: 3 },
    });
  });

  test("a move over the file cap is 422 FILES_MOVE_TOO_LARGE", async () => {
    const bulk = await newOwnerProject("bulk", "unlimited");
    await fill(
      bulk.projectId,
      "/bulk",
      PROJECT_FILE_LIMITS.maxFilesPerMove + 1,
    );
    const refused = await call(
      "POST",
      filesUrl("/moves", bulk.projectId),
      bulk.headers,
      { from: "/bulk", to: "/moved" },
    );
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({
      code: "FILES_MOVE_TOO_LARGE",
      meta: { limit: PROJECT_FILE_LIMITS.maxFilesPerMove },
    });
  });

  test("a full project is 409 with current and limit; usage reports the caps", async () => {
    const full = await newOwnerProject("full", "free");
    await fill(full.projectId, "/filler", FREE_FILE_CAP);

    const usage = await call(
      "GET",
      filesUrl("/usage", full.projectId),
      full.headers,
    );
    expect(usage.status).toBe(200);
    expect(usage.body).toEqual({
      files: FREE_FILE_CAP,
      bytes: 0,
      limits: {
        maxFiles: FREE_FILE_CAP,
        maxFileSizeBytes: PROJECT_FILE_LIMITS.maxFileSizeBytes,
        maxStorageBytes: FREE_STORAGE_CAP,
      },
    });

    const refused = await startUpload(
      "/one-more.txt",
      1,
      {},
      full.projectId,
      full.headers,
    );
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({
      code: "FILES_PROJECT_FULL",
      meta: { current: FREE_FILE_CAP, limit: FREE_FILE_CAP },
    });
  });

  test("growing past the storage cap is 402 without the org id", async () => {
    const capped = await newOwnerProject(
      "storage",
      "free",
      FREE_STORAGE_CAP - 2,
    );
    const refused = await startUpload(
      "/big.txt",
      3,
      {},
      capped.projectId,
      capped.headers,
    );
    expect(refused.status).toBe(402);
    expect(refused.body).toMatchObject({
      code: "USAGE_LIMIT_EXCEEDED_STORAGE",
      meta: { current: FREE_STORAGE_CAP - 2, limit: FREE_STORAGE_CAP },
    });
    expect(refused.body["meta"]).not.toHaveProperty("orgId");
  });

  test("a read member may read but gets 403 writing; an outsider may not read", async () => {
    const reader = await createTestUserAndSession({
      email: `files-routes-reader-${crypto.randomUUID()}@example.com`,
    });
    await getDb()
      .insert(projectMemberships)
      .values({ projectId, userId: reader.userId as UuidV7, role: "read" });
    expect((await call("GET", filesUrl(), reader.authHeaders)).status).toBe(
      200,
    );
    expect(
      (await startUpload("/r.txt", 1, {}, projectId, reader.authHeaders))
        .status,
    ).toBe(403);
    expect(
      (
        await call("POST", filesUrl("/deletes"), reader.authHeaders, {
          paths: ["/r.txt"],
        })
      ).status,
    ).toBe(403);

    const outsider = await createTestUserAndSession({
      email: `files-routes-outsider-${crypto.randomUUID()}@example.com`,
    });
    expect((await call("GET", filesUrl(), outsider.authHeaders)).status).toBe(
      403,
    );
    expect(
      (
        await call(
          "GET",
          `${baseUrl}/projects/${projectId}/run-outputs`,
          outsider.authHeaders,
        )
      ).status,
    ).toBe(403);
  });
});

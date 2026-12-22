import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "@scarn/api/app";
import { createTaskPlaneClient } from "@scarn/sdk";
import {
  createCodeStepFilesClient,
  FilesError,
} from "@scarn/sdk/definitions/steps";
import {
  mcpBridgeStepEnv,
  openMcpBridgeSession,
  type TaskRunFilesApi,
} from "@scarn/worker";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import type { FilesResourceGrant } from "@/tasks/task/domain/grants";
import { createFilesTestHarness } from "tests/files/project-file/integration/project-file-test-support";
import { fixedTimeProvider } from "tests/utils";
import {
  CODE_STEP_NOW,
  startClaimedScheduledRun,
} from "./task-run-code-step-test-support";

/**
 * A code step's `context.files` end to end: the SDK client talks to a real
 * step bridge session, which relays to the real API with the run's claim
 * token and moves the bytes to and from (in-memory) object storage through
 * the presigned URLs the API mints.
 */

const OBJECT_URL = /^https:\/\/store\.test\/(get|put)\/(.+)$/;

describe("task run code-step files", () => {
  const harness = createFilesTestHarness(fixedTimeProvider(CODE_STEP_NOW));
  const app = createApp(harness.appContext);
  const planeClient = createTaskPlaneClient("http://localhost", {
    fetch: (input, init) =>
      app.handle(input instanceof Request ? input : new Request(input, init)),
  });
  const stops: (() => Promise<void>)[] = [];
  let projectId: UuidV7;
  let ownerId: UuidV7;

  beforeAll(async () => {
    const project = await harness.newProject("code-step-files");
    projectId = project.projectId;
    if (project.actor.kind !== "user") {
      throw new Error("Expected a user actor");
    }
    ownerId = project.actor.userAuthz.actorId;
    await harness.writeFile(project, "/shared/notes.txt", "shared notes");
  });

  afterEach(async () => {
    await Promise.all(stops.splice(0).map((stop) => stop()));
  });

  const relay =
    <TInput>(
      call: (
        input: TInput,
      ) => Promise<{ data?: unknown; error?: unknown; response: Response }>,
    ) =>
    async (input: TInput) => {
      const result = await call(input);
      return {
        status: result.response.status,
        body: result.error ?? result.data,
      };
    };

  const filesApi: TaskRunFilesApi = {
    listTaskRunFiles: relay(planeClient.listTaskRunFiles),
    getTaskRunFile: relay(planeClient.getTaskRunFile),
    getTaskRunFileDownloadUrl: relay(planeClient.getTaskRunFileDownloadUrl),
    createTaskRunFileUpload: relay(planeClient.createTaskRunFileUpload),
    recordTaskRunFileUpload: relay(planeClient.recordTaskRunFileUpload),
    moveTaskRunFiles: relay(planeClient.moveTaskRunFiles),
    deleteTaskRunFiles: relay(planeClient.deleteTaskRunFiles),
  };

  /** Object storage behind the presigned `https://store.test/...` URLs. */
  const fetchObject = async (url: string, init: RequestInit) => {
    const [, verb, key] = OBJECT_URL.exec(url) ?? [];
    if (key === undefined) return new Response(null, { status: 404 });
    if (verb === "put") {
      const contentType = new Headers(init.headers).get("content-type");
      await harness.objectStore.putObject({
        key,
        body: new Uint8Array(await new Response(init.body).arrayBuffer()),
        ...(contentType === null ? {} : { contentType }),
      });
      return new Response(null, { status: 200 });
    }
    const object = await harness.objectStore.getObject(key);
    return object
      ? new Response(new Uint8Array(object.body), {
          headers: { "content-length": String(object.sizeBytes) },
        })
      : new Response(null, { status: 404 });
  };

  /** A claimed run with `grants` and its step's `context.files`. */
  const startStep = async (grants: FilesResourceGrant[]) => {
    const claim = await startClaimedScheduledRun(harness.appContext, {
      projectId,
      claimedByUserId: ownerId,
      grants,
    });
    const session = await openMcpBridgeSession({
      servers: {},
      placement: { kind: "host", workspaceDir: "/workspace" },
      env: {},
      signal: new AbortController().signal,
      bindAddress: "127.0.0.1",
      files: {
        taskRunId: claim.task.id,
        claimToken: claim.claimToken,
        api: filesApi,
        fetchObject,
      },
    });
    stops.push(() => session.stop());
    return {
      taskRunId: claim.task.id,
      files: createCodeStepFilesClient(grants, {
        env: mcpBridgeStepEnv(session),
      }),
    };
  };

  test("a step reads a file and writes one, recorded as the run", async () => {
    const folder = `/work/${crypto.randomUUID()}`;
    const { files, taskRunId } = await startStep([
      { resource: "files", action: "read", path: "/shared" },
      { resource: "files", action: "write", path: "/work" },
    ]);

    expect(await files.readText("/shared/notes.txt")).toBe("shared notes");

    const written = await files.write(`${folder}/report.csv`, "a,b\n1,2\n");
    expect(written).toMatchObject({
      path: `${folder}/report.csv`,
      revision: 1,
      sizeBytes: 8,
      contentType: "text/csv",
      updatedByTaskRunId: taskRunId,
      updatedByUserId: ownerId,
    });
    expect(await files.readText(`${folder}/report.csv`)).toBe("a,b\n1,2\n");
    expect(await files.stat(`${folder}/report.csv`)).toMatchObject({
      revision: 1,
    });
  });

  test("a step pages a folder with the bridge's cursor", async () => {
    const folder = `/work/${crypto.randomUUID()}`;
    const { files } = await startStep([
      { resource: "files", action: "write", path: "/work" },
    ]);
    await files.write(`${folder}/1.txt`, "1");
    await files.write(`${folder}/2.txt`, "2");

    const first = await files.list(folder, { limit: 1 });
    expect(first.items).toHaveLength(1);
    expect(first.nextAfter).not.toBeNull();
    const second = await files.list(folder, {
      limit: 1,
      after: first.nextAfter ?? undefined,
    });
    expect(second.items).toHaveLength(1);
    expect(second.items[0]?.name).not.toBe(first.items[0]?.name);
    expect(second.nextAfter).toBeNull();
  });

  test("a write the API refuses fails with its code and stores nothing", async () => {
    const { files } = await startStep([
      { resource: "files", action: "read", path: "/shared" },
      { resource: "files", action: "write", path: "/work" },
    ]);

    let refused: Error | undefined;
    try {
      await files.write("/shared/notes.txt", "replaced");
    } catch (error) {
      refused = error as Error;
    }
    expect(refused).toBeInstanceOf(FilesError);
    expect(refused).toMatchObject({ code: "FILES_GRANT_MISSING" });
    expect(await files.readText("/shared/notes.txt")).toBe("shared notes");
  });
});

import { createScarnClient } from "@scarn/sdk/client";
import { createFilesCommand } from "../src/commands/files";
import type { FileView } from "../src/lib/files-format";
import { runAction } from "./action-harness";

/**
 * A `scarn files` command over a fake API: records each request, answers
 * with `replies`, and fakes the local disk, the upload, the download and
 * the confirmation prompt.
 */

export const PROJECT_ID = "0196a000-0000-7000-8000-000000000001";
export const BASE = `/api/projects/${PROJECT_ID}`;
export const PIPELINE_ID = "0196a000-0000-7000-8000-0000000000aa";
export const RUN_ID = "0196a000-0000-7000-8000-000000003f9a";
export const TASK_RUN_ID = "0196a000-0000-7000-8000-0000000000cc";
export const ARTIFACT_ID = "0196a000-0000-7000-8000-0000000000dd";

export type Sent = {
  method: string;
  path: string;
  query: string;
  body: unknown;
};
export type Reply = { status?: number; body: unknown };

export const file = (path: string, overrides: Partial<FileView> = {}) => ({
  type: "file" as const,
  id: "0196a000-0000-7000-8000-000000000f01",
  path,
  name: path.split("/").at(-1) ?? "",
  revision: 2,
  sizeBytes: 2048,
  contentType: "text/markdown",
  kind: "generic" as const,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-20T14:05:09.000Z",
  updatedByUserId: "0196a000-0000-7000-8000-00000000beef",
  updatedByTaskRunId: null,
  ...overrides,
});

export const problem = (status: number, extra: Record<string, unknown>) => ({
  status,
  body: { type: "about:blank", title: "Refused", status, ...extra },
});

export function setup(
  replies: (sent: Sent) => Reply,
  options: { answer?: boolean; local?: Record<string, string> } = {},
) {
  const sent: Sent[] = [];
  const uploads: { url: string; bytes: number }[] = [];
  const downloads: { url: string; outPath: string }[] = [];
  const asked: string[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const text = await request.text();
    const call: Sent = {
      method: request.method,
      path: url.pathname,
      query: url.search,
      body: text === "" ? undefined : (JSON.parse(text) as unknown),
    };
    sent.push(call);
    const reply = replies(call);
    return Response.json(reply.body, { status: reply.status ?? 200 });
  };
  const client = createScarnClient("http://scarn.test", { fetch });
  const command = createFilesCommand({
    connect: () => Promise.resolve({ client, projectId: PROJECT_ID }),
    readLocalFile: (filePath) => {
      const content = options.local?.[filePath];
      return content === undefined
        ? Promise.reject(new Error(`ENOENT: ${filePath}`))
        : Promise.resolve(new TextEncoder().encode(content));
    },
    upload: (url, bytes) => {
      uploads.push({ url, bytes: bytes.byteLength });
      return Promise.resolve();
    },
    download: (url, outPath) => {
      downloads.push({ url, outPath });
      return Promise.resolve({ bytes: 5 });
    },
    confirm: (message, yes) => {
      asked.push(message);
      return Promise.resolve(yes || (options.answer ?? false));
    },
  });
  return {
    sent,
    uploads,
    downloads,
    asked,
    run: (args: readonly string[]) => runAction(command, ["files", ...args]),
  };
}

export const query = (call: Sent | undefined) =>
  Object.fromEntries(new URLSearchParams(call?.query));

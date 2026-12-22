import path from "node:path";
import {
  SCARN_FILES_DOWNLOAD_TOOL,
  SCARN_FILES_LIST_TOOL,
  SCARN_FILES_READ_TOOL,
} from "../scarn-files-read-tools";
import { workItemTestWorkspace } from "./work-item-test-workspace";

/** Test support for the files tools: grants, a workspace and a fake API and object store. */
export const READ_TOOLS = [
  SCARN_FILES_LIST_TOOL,
  SCARN_FILES_READ_TOOL,
  SCARN_FILES_DOWNLOAD_TOOL,
];

export const filesGrant = (
  action: "read" | "write" | "delete",
  folderPath: string,
  overwrite?: boolean,
) => ({
  resource: "files",
  action,
  path: folderPath,
  ...(overwrite === undefined ? {} : { overwrite }),
});

export const filesWorkspace = (grants: unknown[], overrides = {}) =>
  workItemTestWorkspace({ workItemId: null, grants, ...overrides });

export type Call = {
  url: string;
  method: string;
  body: unknown;
  headers: Headers;
};

export const API = "http://api.test/api/task-runs/task-run-1/";

export const fileInfo = (
  filePath: string,
  overrides: Record<string, unknown> = {},
) => ({
  id: "file-1",
  path: filePath,
  name: path.posix.basename(filePath),
  revision: 3,
  sizeBytes: 12,
  contentType: "text/plain",
  kind: "generic",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-02T00:00:00.000Z",
  updatedByUserId: null,
  updatedByTaskRunId: null,
  ...overrides,
});

export const problem = (
  status: number,
  code: string,
  detail: string,
  meta = {},
) =>
  new Response(
    JSON.stringify({
      type: "about:blank",
      title: detail,
      status,
      detail,
      code,
      meta,
    }),
    { status, headers: { "content-type": "application/problem+json" } },
  );

/** A fake API and object store: `routes` answers by route (or object URL). */
export function fakeApi(
  routes: Record<string, (body: Record<string, unknown>) => Response>,
): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    let body: unknown = null;
    if (
      init?.body instanceof ReadableStream ||
      init?.body instanceof Uint8Array
    ) {
      body = await new Response(init.body).text();
    } else if (typeof init?.body === "string") {
      body = JSON.parse(init.body) as unknown;
    }
    calls.push({ url, method: init?.method ?? "GET", body, headers });
    const route = url.startsWith(API) ? url.slice(API.length) : url;
    const handler = routes[route];
    if (handler === undefined) {
      return new Response("not found", { status: 404 });
    }
    return handler((body ?? {}) as Record<string, unknown>);
  }) as unknown as typeof fetch;
  return { fetch: fetchImpl, calls };
}

// eslint-disable-next-line local/no-unknown-parameter-type -- any JSON body
export const json = (value: unknown) => new Response(JSON.stringify(value));

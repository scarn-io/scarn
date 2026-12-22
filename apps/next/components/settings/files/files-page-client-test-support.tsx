import { mock } from "bun:test";
import {
  parseUuidV7,
  type ProjectFolderEntryContract,
  type RunOutputsEntryContract,
} from "@scarn/api/frontend-contracts";
import { installDom } from "@/tests/support/install-dom";

/**
 * Shared harness for the `FilesPageClient` write tests. The DOM globals are
 * installed before React DOM and Testing Library load (hence the dynamic
 * imports). The browser API client and `fetch` (the presigned PUT) are
 * replaced by stubs that record calls in `apiState`.
 */
installDom();
Object.assign(globalThis, {
  requestAnimationFrame: (cb: FrameRequestCallback) =>
    setTimeout(() => {
      cb(Date.now());
    }, 0),
  cancelAnimationFrame: (id: number) => {
    clearTimeout(id);
  },
});

type ApiResult = { data: unknown; error: unknown };
type UploadBody = {
  path: string;
  sizeBytes: number;
  contentType?: string;
  ifRevision?: number;
};
type SaveBody = {
  artifactId?: string;
  bundleId?: string;
  destination: string;
  ifRevision?: number;
};

export const PROJECT_ID = "01966a2c-9494-7db5-aa46-0f8f5cbbe000";
const ADA_ID = "0198f2c4-0000-7000-8000-0000000000aa";
const FILE_ID = "0198f2c4-0000-7000-8000-0000000000d4";
export const UPLOAD_ID = "0198f2c4-0000-7000-8000-0000000000e5";
export const UPLOAD_URL = "https://bucket.example/upload?signed";
const BASE = "/tester/demo/settings/files";

// eslint-disable-next-line local/no-unknown-parameter-type
export const ok = (data: unknown): ApiResult => ({ data, error: null });
export const problem = (
  status: number,
  body: Record<string, unknown>,
): ApiResult => ({
  data: null,
  error: { status, value: { status, ...body } },
});

export const apiState = {
  uploadResults: [] as ApiResult[],
  recordResult: ok({}),
  moveResult: ok({ moved: [] }),
  deleteResult: ok({ deleted: [], freedBytes: 0 }),
  saveResults: [] as ApiResult[],
  saveCalls: [] as SaveBody[],
  uploadCalls: [] as UploadBody[],
  recordCalls: [] as { uploadId: string; sizeBytes: number }[],
  moveCalls: [] as { from: string; to: string }[],
  deleteCalls: [] as { paths: string[]; ifRevision?: number }[],
  putCalls: [] as { url: string; contentType: string | null }[],
};

export const routerState = { refreshes: 0 };

void mock.module("next/navigation", () => ({
  usePathname: () => BASE,
  useRouter: () => ({
    push: () => {},
    refresh: () => {
      routerState.refreshes += 1;
    },
  }),
}));

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        files: {
          get: () => Promise.resolve(ok({ items: [], nextAfter: null })),
          uploads: Object.assign(
            ({ uploadId }: { uploadId: string }) => ({
              record: {
                post: (body: { sizeBytes: number }) => {
                  apiState.recordCalls.push({ uploadId, ...body });
                  return Promise.resolve(apiState.recordResult);
                },
              },
            }),
            {
              post: (body: UploadBody) => {
                apiState.uploadCalls.push(body);
                return Promise.resolve(
                  apiState.uploadResults.shift() ??
                    ok({
                      uploadId: UPLOAD_ID,
                      uploadUrl: UPLOAD_URL,
                      expiresInSeconds: 900,
                    }),
                );
              },
            },
          ),
          moves: {
            post: (body: { from: string; to: string }) => {
              apiState.moveCalls.push(body);
              return Promise.resolve(apiState.moveResult);
            },
          },
          deletes: {
            post: (body: { paths: string[]; ifRevision?: number }) => {
              apiState.deleteCalls.push(body);
              return Promise.resolve(apiState.deleteResult);
            },
          },
          saves: {
            post: (body: SaveBody) => {
              apiState.saveCalls.push(body);
              return Promise.resolve(
                apiState.saveResults.shift() ?? ok({ files: [file] }),
              );
            },
          },
        },
      }),
    },
  }),
}));

export const { cleanup, fireEvent, render, waitFor, within } =
  await import("@testing-library/react");
const { FilesPageClient } = await import("./files-page-client");
const { parseFilesView } = await import("./files-location");
const { ProjectRouteProvider } =
  await import("@/components/project-route-context");

export const file: ProjectFolderEntryContract = {
  type: "file",
  id: parseUuidV7(FILE_ID),
  path: "/reports/q4.csv",
  name: "q4.csv",
  revision: 3,
  sizeBytes: 512,
  contentType: "text/csv",
  kind: "generic",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-12-02T00:00:00.000Z",
  updatedByUserId: parseUuidV7(ADA_ID),
  updatedByTaskRunId: null,
};

export const subfolder: ProjectFolderEntryContract = {
  type: "folder",
  name: "old",
  path: "/reports/old",
  updatedAt: "2026-12-01T10:00:00.000Z",
  fileCount: 2,
  sizeBytes: 2048,
};

const WRITER = ["files:read", "files:write"];
export const READER = ["files:read"];

export const renderPage = ({
  permissions = WRITER,
  params = { path: "/reports" },
  items = [subfolder, file],
  runItems = [],
}: {
  permissions?: string[];
  params?: Record<string, string>;
  items?: ProjectFolderEntryContract[];
  runItems?: RunOutputsEntryContract[];
} = {}) => {
  const view = parseFilesView(params);
  return render(
    <ProjectRouteProvider
      username="tester"
      projectSlug="demo"
      projectId={PROJECT_ID}
      isMember
      permissions={permissions}
    >
      <FilesPageClient
        projectId={PROJECT_ID}
        view={view}
        listing={
          view.location.area === "runs"
            ? {
                area: "runs",
                page: { items: runItems, nextAfter: null },
                labels: {},
              }
            : {
                area: "project",
                page: { items, nextAfter: null },
                runsUpdatedAt: null,
              }
        }
        usage={null}
        writers={{ [ADA_ID]: "ada" }}
      />
    </ProjectRouteProvider>,
  );
};

export const dialog = (view: ReturnType<typeof render>) =>
  within(view.getByRole("dialog"));

export const csv = (name = "q4.csv") =>
  new File(["a,b\n1,2\n"], name, { type: "text/csv" });

export const pickFiles = (view: ReturnType<typeof render>, files: File[]) => {
  fireEvent.change(view.getByLabelText("Files to upload"), {
    target: { files },
  });
};

const originalFetch = globalThis.fetch;

export const resetFilesHarness = () => {
  apiState.uploadResults = [];
  apiState.recordResult = ok({});
  apiState.moveResult = ok({ moved: [] });
  apiState.deleteResult = ok({ deleted: [], freedBytes: 0 });
  apiState.saveResults = [];
  apiState.saveCalls.length = 0;
  apiState.uploadCalls.length = 0;
  apiState.recordCalls.length = 0;
  apiState.moveCalls.length = 0;
  apiState.deleteCalls.length = 0;
  apiState.putCalls.length = 0;
  routerState.refreshes = 0;
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    apiState.putCalls.push({ url, contentType: headers.get("Content-Type") });
    return Promise.resolve(new Response(null, { status: 200 }));
  }) as typeof fetch;
};

export const restoreFilesHarness = () => {
  cleanup();
  globalThis.fetch = originalFetch;
};

import { afterEach, describe, expect, mock, test } from "bun:test";
import {
  parseUuidV7,
  type ProjectArtifactDetailContract,
} from "@scarn/api/frontend-contracts";
import { installDom } from "@/tests/support/install-dom";

installDom();

type SaveBody = {
  artifactId?: string;
  destination: string;
  ifRevision?: number;
};

const saveCalls: SaveBody[] = [];

void mock.module("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        files: {
          saves: {
            post: (body: SaveBody) => {
              saveCalls.push(body);
              return Promise.resolve({
                data: { files: [{ path: "/archive/trace.zip" }] },
                error: null,
              });
            },
          },
        },
      }),
    },
  }),
}));

const { cleanup, fireEvent, render, waitFor, within } =
  await import("@testing-library/react");
const { ArtifactPageClient } = await import("./artifact-page-client");

const ARTIFACT_ID = "0198f2c4-0000-7000-8000-0000000000a1";

const artifact = (
  overrides: Partial<ProjectArtifactDetailContract> = {},
): ProjectArtifactDetailContract => ({
  id: parseUuidV7(ARTIFACT_ID),
  taskRunId: parseUuidV7("0198f2c4-0000-7000-8000-0000000000b2"),
  projectId: parseUuidV7("0198f2c4-0000-7000-8000-0000000000c3"),
  relativeStorePath: "playwright/trace.zip",
  sizeBytes: 2048,
  contentType: "application/zip",
  kind: "playwright-trace",
  createdAt: "2026-12-01T10:00:00.000Z",
  status: "available",
  pipelineRunId: null,
  turn: null,
  attempt: null,
  nodeKey: null,
  ...overrides,
});

const project = { name: "Demo", ownerUsername: "tester", slug: "demo" };

const saveButton = (view: ReturnType<typeof render>) =>
  view.getByRole("button", { name: "Save trace.zip to Files" });

afterEach(() => {
  cleanup();
  saveCalls.length = 0;
});

describe("ArtifactPageClient Save to Files", () => {
  test("saves the artifact to the path typed in the dialog", async () => {
    const view = render(
      <ArtifactPageClient
        artifact={artifact()}
        project={project}
        canSaveToFiles
      />,
    );

    fireEvent.click(saveButton(view));
    const dialog = within(view.getByRole("dialog"));
    expect(dialog.getByLabelText("Path")).toHaveProperty("value", "/trace.zip");
    fireEvent.change(dialog.getByLabelText("Path"), {
      target: { value: "/archive/" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(
        view.getByText("Saved trace.zip to /archive/trace.zip."),
      ).toBeTruthy();
    });
    expect(saveCalls).toEqual([
      { artifactId: ARTIFACT_ID, destination: "/archive/", ifRevision: 0 },
    ]);
  });

  test("is disabled without files:write and once expired", () => {
    const reader = render(
      <ArtifactPageClient artifact={artifact()} project={project} />,
    );
    expect(saveButton(reader)).toHaveProperty("disabled", true);
    reader.unmount();

    const expired = render(
      <ArtifactPageClient
        artifact={artifact({ status: "expired" })}
        project={project}
        canSaveToFiles
      />,
    );
    expect(saveButton(expired)).toHaveProperty("disabled", true);
  });
});

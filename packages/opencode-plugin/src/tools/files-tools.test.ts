import { describe, expect, test } from "bun:test";
import { loadCurrentExecutionInfo } from "./_shared/current-execution";
import {
  fakeApi,
  filesGrant,
  filesWorkspace,
  json,
  READ_TOOLS,
} from "./_shared/files-test-support";
import { createFilesTools } from "./files-tools";
import {
  deleteProjectFiles,
  SCARN_FILES_DELETE_TOOL,
  SCARN_FILES_MOVE_TOOL,
  SCARN_FILES_WRITE_TOOL,
} from "./scarn-files-write-tools";

async function toolsFor(grants: unknown[], overrides = {}) {
  const directory = await filesWorkspace(grants, overrides);
  const info = await loadCurrentExecutionInfo(directory);
  return createFilesTools(directory, info);
}

describe("createFilesTools", () => {
  test.concurrent("registers only the tools the grants allow", async () => {
    const names = async (grants: unknown[]) =>
      (await toolsFor(grants)).map((tool) => tool.name).sort();

    expect(await names([])).toEqual([]);
    expect(await names([filesGrant("read", "/")])).toEqual(
      [...READ_TOOLS].sort(),
    );
    expect(await names([filesGrant("write", "/reports")])).toEqual(
      [...READ_TOOLS, SCARN_FILES_WRITE_TOOL].sort(),
    );
    expect(
      await names([filesGrant("read", "/"), filesGrant("delete", "/drafts")]),
    ).toEqual(
      [
        ...READ_TOOLS,
        SCARN_FILES_WRITE_TOOL,
        SCARN_FILES_MOVE_TOOL,
        SCARN_FILES_DELETE_TOOL,
      ].sort(),
    );
  });

  test.concurrent("registers none without API access", async () => {
    expect(await toolsFor([filesGrant("delete", "/")], { api: null })).toEqual(
      [],
    );
  });

  test.concurrent(
    "offers ifRevision on write only with an overwrite",
    async () => {
      const writeTool = async (grants: unknown[]) =>
        (await toolsFor(grants)).find(
          (tool) => tool.name === SCARN_FILES_WRITE_TOOL,
        );

      const createOnly = await writeTool([filesGrant("write", "/reports")]);
      const overwrite = await writeTool([
        filesGrant("write", "/reports", true),
      ]);

      expect(JSON.stringify(createOnly?.input)).not.toContain("ifRevision");
      expect(createOnly?.description).not.toContain("To replace a file");
      expect(JSON.stringify(overwrite?.input)).toContain("ifRevision");
      expect(overwrite?.description).toContain("To replace a file");
    },
  );

  test("tool descriptions", async () => {
    const tools = await toolsFor([
      filesGrant("read", "/"),
      filesGrant("delete", "/drafts"),
    ]);
    const createOnlyWrite = (
      await toolsFor([filesGrant("write", "/reports")])
    ).find((tool) => tool.name === SCARN_FILES_WRITE_TOOL);

    expect(
      Object.fromEntries([
        ...tools.map((tool) => [
          tool.name,
          { description: tool.description, input: tool.input },
        ]),
        [
          `${SCARN_FILES_WRITE_TOOL} (create only)`,
          {
            description: createOnlyWrite?.description,
            input: createOnlyWrite?.input,
          },
        ],
      ]),
    ).toMatchSnapshot();
  });
});

describe("scarn-files-delete", () => {
  test.concurrent("sends ifRevision only for a single path", async () => {
    const directory = await filesWorkspace([filesGrant("delete", "/")]);
    const { fetch, calls } = fakeApi({
      "files-deletes": () => json({ deleted: ["/a.md"], bytesFreed: 12 }),
    });

    expect(
      await deleteProjectFiles(
        { paths: ["/a.md", "/b.md"], ifRevision: 2 },
        directory,
        fetch,
      ),
    ).toContain("applies to deleting a single file");
    expect(
      JSON.parse(
        await deleteProjectFiles(
          { paths: ["/a.md"], ifRevision: 2 },
          directory,
          fetch,
        ),
      ),
    ).toEqual({ deleted: ["/a.md"], bytesFreed: 12 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toEqual({
      claimToken: "claim-1",
      paths: ["/a.md"],
      ifRevision: 2,
    });
  });
});

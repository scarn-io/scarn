import { describe, expect, setDefaultTimeout, test } from "bun:test";
import type { CliError } from "../src/lib/cli-error";
import { rejection } from "./action-harness";
import {
  ARTIFACT_ID,
  BASE,
  file,
  problem,
  setup,
  TASK_RUN_ID,
} from "./files-harness";

setDefaultTimeout(15_000);

const BUNDLE_ID = "0196a000-0000-7000-8000-0000000000ee";

describe("scarn files save", () => {
  test("saves an artifact create-only, with ifRevision 0", async () => {
    const { sent, run } = setup(() => ({
      body: {
        files: [
          file("/kept/report.html", {
            revision: 1,
            sizeBytes: 5,
            updatedByTaskRunId: TASK_RUN_ID,
          }),
        ],
      },
    }));

    const stdout = await run(["save", ARTIFACT_ID, "kept/"]);

    expect(sent.map((call) => call.path)).toEqual([`${BASE}/files/saves`]);
    expect(sent[0]?.body).toEqual({
      artifactId: ARTIFACT_ID,
      destination: "/kept/",
      ifRevision: 0,
    });
    expect(stdout).toBe(
      `Saved ${ARTIFACT_ID} to /kept/report.html (revision 1, 5 B).\n`,
    );
  });

  test("--bundle --overwrite saves a bundle, replacing files", async () => {
    const { sent, run } = setup(() => ({
      body: {
        files: [
          file("/site/a.js", { sizeBytes: 1024 }),
          file("/site/index.html", { sizeBytes: 1024 }),
        ],
      },
    }));

    const stdout = await run([
      "save",
      BUNDLE_ID,
      "/site",
      "--bundle",
      "--overwrite",
    ]);

    expect(sent[0]?.body).toEqual({
      bundleId: BUNDLE_ID,
      destination: "/site",
    });
    expect(stdout).toBe("Saved 2 files to /site (2 KiB).\n");
  });

  test("refuses to replace a file and suggests --overwrite", async () => {
    const { run } = setup(() =>
      problem(409, {
        code: "FILES_REVISION_CONFLICT",
        detail: "exists",
        meta: { path: "/kept/report.html", expected: 0, actual: 2 },
      }),
    );

    const error = await rejection(run(["save", ARTIFACT_ID, "/kept/"]));

    expect((error as CliError).code).toBe("file_exists");
    expect(error.message).toBe(
      "/kept/report.html already exists. Pass --overwrite to replace it.",
    );
  });

  test("an expired output fails with the API's reason", async () => {
    const { run } = setup(() =>
      problem(410, {
        code: "FILES_SOURCE_EXPIRED",
        detail: "Run output has expired",
      }),
    );

    const error = await rejection(run(["save", ARTIFACT_ID, "/x.md"]));

    expect(error.message).toContain(`Could not save ${ARTIFACT_ID} to /x.md`);
    expect(error.message).toContain("expired");
  });
});

import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { artifact, z } from "@scarn/sdk/steps";
import {
  findSubmittableArtifactFields,
  type StepArtifactSubmissions,
} from "@scarn/shared-core/task-files";
import {
  checkReturnedArtifactPaths,
  checkSubmittedArtifactFiles,
  readStepArtifactSubmissions,
  writeStepArtifactSubmissions,
} from "./step-artifact-submissions-files";

const schema = z.toJSONSchema(
  z.object({
    report: z.string(),
    reproVideo: artifact({ accept: [".webm"] }).nullable(),
    details: z
      .object({ screenshot: artifact({ accept: [".png"] }) })
      .optional(),
    shots: z.array(artifact()),
  }),
);
const fields = findSubmittableArtifactFields(schema);

const submitted = (stored: string) => ({
  kind: "file" as const,
  stored,
  sourcePath: `/tmp/${stored}`,
  sizeBytes: 3,
});

describe("artifacts.json on disk", () => {
  test.concurrent("round-trips and checks stored files", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "scarn-artifacts-"));
    expect(await readStepArtifactSubmissions(workspace)).toEqual({
      fields: {},
      extra: [],
    });

    const submissions: StepArtifactSubmissions = {
      fields: {
        reproVideo: submitted("reproVideo.webm"),
        "details.screenshot": submitted("details.screenshot.png"),
      },
      extra: [],
    };
    await writeStepArtifactSubmissions(workspace, submissions);
    expect(await readStepArtifactSubmissions(workspace)).toEqual(submissions);

    await writeFile(
      join(workspace, ".scarn/current-execution/artifacts.json"),
      JSON.stringify({ fields: { bad: { stored: 1 } }, extra: [] }),
    );
    await expect(readStepArtifactSubmissions(workspace)).rejects.toThrow(
      ".scarn/current-execution/artifacts.json is malformed",
    );
    await writeStepArtifactSubmissions(workspace, submissions);

    await mkdir(join(workspace, ".scarn/step-artifacts"), {
      recursive: true,
    });
    await writeFile(
      join(workspace, ".scarn/step-artifacts/reproVideo.webm"),
      "vid",
    );
    expect(
      await checkSubmittedArtifactFiles({
        workspacePath: workspace,
        fields,
        submissions,
      }),
    ).toEqual([
      '`details.screenshot` was submitted as details.screenshot.png, but .scarn/step-artifacts/details.screenshot.png is missing or empty. Save the file again and call `scarn-submit-artifact` with `field: "details.screenshot"`.',
    ]);
  });
});

describe("checkReturnedArtifactPaths", () => {
  test.concurrent(
    "accepts files inside the folder and rejects escapes, missing files and wrong extensions",
    async () => {
      const workspace = await mkdtemp(join(tmpdir(), "scarn-returned-"));
      await mkdir(join(workspace, ".scarn/step-artifacts/details"), {
        recursive: true,
      });
      await writeFile(
        join(workspace, ".scarn/step-artifacts/details/shot.png"),
        "png",
      );

      expect(
        await checkReturnedArtifactPaths({
          workspacePath: workspace,
          fields,
          findings: {
            reproVideo: null,
            details: { screenshot: "details/shot.png" },
          },
        }),
      ).toEqual([]);

      expect(
        await checkReturnedArtifactPaths({
          workspacePath: workspace,
          fields,
          findings: {
            reproVideo: "/abs/clip.webm",
            details: { screenshot: "details/shot.jpg" },
          },
        }),
      ).toEqual([
        '`reproVideo` must be a path relative to .scarn/step-artifacts (use `Artifact.path("<name>")`), got "/abs/clip.webm".',
        "`details.screenshot` is details/shot.jpg, but .scarn/step-artifacts/details/shot.jpg is missing or empty.",
      ]);

      await writeFile(join(workspace, ".scarn/step-artifacts/clip.mp4"), "mp4");
      expect(
        await checkReturnedArtifactPaths({
          workspacePath: workspace,
          fields,
          findings: {
            reproVideo: "clip.mp4",
            details: { screenshot: "./x.png" },
          },
        }),
      ).toEqual([
        "`reproVideo` accepts .webm, but clip.mp4 has .mp4.",
        '`details.screenshot` must be a path relative to .scarn/step-artifacts (use `Artifact.path("<name>")`), got "./x.png".',
      ]);
    },
  );
});

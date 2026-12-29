import { describe, expect, test } from "bun:test";
import { artifact } from "@scarn/sdk/steps";
import { z } from "zod";
import {
  applyArtifactSubmissions,
  findSubmittableArtifactFields,
  findSubmittableArtifactFieldsWithProblems,
  stepArtifactSubmissionsSchema,
  type StepArtifactSubmissions,
} from "../../src/task-files";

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

describe("findSubmittableArtifactFields", () => {
  test.concurrent("skips fields inside arrays", () => {
    expect(fields.map((field) => field.path)).toEqual([
      "reproVideo",
      "details.screenshot",
    ]);
  });

  test.concurrent("reports keyword problems alongside the fields", () => {
    const result = findSubmittableArtifactFieldsWithProblems({
      type: "object",
      properties: {
        clip: {
          type: "string",
          "x-scarn-artifact": { accept: [".mp4"], maxBytes: 10 },
        },
        shots: {
          type: "array",
          items: { type: "string", "x-scarn-artifact": { accept: [] } },
        },
      },
    });
    expect(result.fields.map((field) => field.path)).toEqual(["clip"]);
    expect(result.problems).toEqual([
      { path: "clip", message: 'unknown key "maxBytes"' },
    ]);
  });
});

describe("applyArtifactSubmissions — fill", () => {
  test.concurrent("fills stored names, nulls and nested parents", () => {
    const result = applyArtifactSubmissions({
      findings: { report: "r", shots: [] },
      fields,
      submissions: {
        fields: { "details.screenshot": submitted("details.screenshot.png") },
        extra: [],
      },
      mode: "fill",
    });
    expect(result).toEqual({
      findings: {
        report: "r",
        shots: [],
        reproVideo: null,
        details: { screenshot: "details.screenshot.png" },
      },
      problems: [],
    });
  });

  test.concurrent(
    "reports agent-written values and missing required fields",
    () => {
      const input = { report: "r", reproVideo: "/tmp/x.webm" };
      const result = applyArtifactSubmissions({
        findings: input,
        fields,
        submissions: { fields: {}, extra: [] },
        mode: "fill",
      });
      expect(result.problems).toEqual([
        '`reproVideo` is filled in from submitted artifacts. Remove it and call `scarn-submit-artifact` with `field: "reproVideo"`.',
        '`details.screenshot` is required. Save the file and call `scarn-submit-artifact` with `field: "details.screenshot"` first.',
      ]);
      expect(input.reproVideo).toBe("/tmp/x.webm");
    },
  );
});

describe("applyArtifactSubmissions — verify", () => {
  const submissions: StepArtifactSubmissions = {
    fields: {
      reproVideo: submitted("reproVideo.webm"),
      "details.screenshot": submitted("details.screenshot.png"),
    },
    extra: [],
  };

  test.concurrent("accepts findings that match the submissions", () => {
    const findings = {
      report: "r",
      reproVideo: "reproVideo.webm",
      details: { screenshot: "details.screenshot.png" },
    };
    expect(
      applyArtifactSubmissions({
        findings,
        fields,
        submissions,
        mode: "verify",
      }),
    ).toEqual({ findings, problems: [] });
  });

  test.concurrent("reports values that differ from the submissions", () => {
    const result = applyArtifactSubmissions({
      findings: { report: "r", reproVideo: "other.webm" },
      fields,
      submissions,
      mode: "verify",
    });
    expect(result.problems).toEqual([
      '`reproVideo` is "other.webm" in the findings, but the submitted artifacts record "reproVideo.webm".',
      '`details.screenshot` is null in the findings, but the submitted artifacts record "details.screenshot.png".',
    ]);
  });
});

describe("artifacts.json format", () => {
  test.concurrent("reads an older file without kind as files", () => {
    expect(
      stepArtifactSubmissionsSchema.parse({
        fields: {
          reproVideo: { stored: "a.webm", sourcePath: "a.webm", sizeBytes: 3 },
        },
        extra: [{ stored: "b.png", sourcePath: "b.png", sizeBytes: 4 }],
      }),
    ).toEqual({
      fields: {
        reproVideo: {
          kind: "file",
          stored: "a.webm",
          sourcePath: "a.webm",
          sizeBytes: 3,
        },
      },
      extra: [
        { kind: "file", stored: "b.png", sourcePath: "b.png", sizeBytes: 4 },
      ],
    });
  });
});

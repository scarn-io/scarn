import { describe, expect, test } from "bun:test";
import { artifact } from "@scarn/sdk/steps";
import { z } from "zod";
import {
  applyArtifactSubmissions,
  findSubmittableArtifactFields,
} from "../../src/task-files";

const bundleSchema = z.toJSONSchema(
  z.object({
    report: artifact.bundle({ share: true }),
    site: artifact.bundle({ entry: "docs/start.html" }).nullable(),
    clip: artifact().nullable(),
  }),
);
const bundleFields = findSubmittableArtifactFields(bundleSchema);

const submittedBundle = (stored: string, entry = "index.html") => ({
  kind: "bundle" as const,
  stored,
  sourcePath: `/tmp/${stored}`,
  sizeBytes: 10,
  entry,
  fileCount: 2,
});

describe("bundle fields", () => {
  test.concurrent("fill writes the bundle root into the field", () => {
    const result = applyArtifactSubmissions({
      findings: {},
      fields: bundleFields,
      submissions: {
        fields: { report: submittedBundle("report") },
        extra: [submittedBundle("scratch")],
      },
      mode: "fill",
    });
    expect(result).toEqual({
      findings: { report: "report", site: null, clip: null },
      problems: [],
    });
  });

  test.concurrent("fill reports a missing required bundle", () => {
    const result = applyArtifactSubmissions({
      findings: {},
      fields: bundleFields,
      submissions: { fields: {}, extra: [] },
      mode: "fill",
    });
    expect(result.problems).toEqual([
      '`report` is required. Save the folder and call `scarn-submit-artifact` with `field: "report"` first.',
    ]);
  });

  test.concurrent("verify accepts a matching bundle root", () => {
    const findings = { report: "report", site: null, clip: null };
    expect(
      applyArtifactSubmissions({
        findings,
        fields: bundleFields,
        submissions: {
          fields: { report: submittedBundle("report") },
          extra: [],
        },
        mode: "verify",
      }),
    ).toEqual({ findings, problems: [] });
  });
});

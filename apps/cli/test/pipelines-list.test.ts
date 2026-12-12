import { describe, expect, test } from "bun:test";
import {
  formatPipelineList,
  type PipelineListItem,
} from "../src/commands/pipelines-list";

const pipeline = (
  key: string,
  overrides: Partial<PipelineListItem> = {},
): PipelineListItem => ({
  id: `pipe-${key}`,
  projectId: "proj",
  key,
  name: key,
  archivedAt: null,
  currentVersion: null,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  setup: null,
  ...overrides,
});

const setup = (key: string, kind: "library" | "custom") => ({
  id: `setup-${key}`,
  key,
  kind,
  state: "active" as const,
  upgradeAvailable: false,
});

describe("formatPipelineList", () => {
  test("shows each pipeline's active version and owner", () => {
    expect(
      formatPipelineList([
        pipeline("triage", {
          name: "Triage",
          currentVersion: {
            id: "v",
            pipelineDefinitionId: "pipe-triage",
            version: 3,
            schemaVersion: 1,
            contentHash: "h",
            definition: {},
            steps: [],
            origin: "push",
            createdByUserId: null,
            gitCommit: null,
            gitBranch: null,
            createdAt: "2026-11-01T00:00:00.000Z",
          },
        }),
        pipeline("jira-import", { setup: setup("jira-import", "library") }),
        pipeline("bugs", { setup: setup("bugs", "custom") }),
      ]),
    ).toBe(
      [
        "Pipelines (3)",
        "  triage  v3  git  Triage",
        "  jira-import  unpublished  setup:jira-import",
        "  bugs  unpublished  setup:bugs (custom)",
      ].join("\n"),
    );
  });

  test("says so when there are none", () => {
    expect(formatPipelineList([])).toBe("No pipelines in this project.");
  });
});

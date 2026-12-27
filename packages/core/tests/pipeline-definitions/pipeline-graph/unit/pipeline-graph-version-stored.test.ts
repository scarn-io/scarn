import { describe, expect } from "bun:test";
import { pipelineDocumentSchema } from "@scarn/sdk/contracts/pipeline-document";
import {
  CURRENT_PIPELINE_GRAPH_VERSION_SCHEMA_VERSION,
  pipelineDocumentV1ToV2,
  readStoredPipelineDocument,
  storedPipelineDocumentV1Schema,
  type StoredPipelineGraphVersionColumns,
} from "@/pipeline-definitions/pipeline-graph/contracts/pipeline-graph-version-stored";
import { pipelineGraphVersionFromRow } from "@/pipeline-definitions/pipeline-graph/infra/drizzle-pipeline-graph-version-repo";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { concurrentTest } from "tests/utils";
import v1MultiNodeFixture from "../fixtures/v1-multi-node.json";
import v1WayfinderFixture from "../fixtures/v1-wayfinder.json";
import v2ConversationKeyFixture from "../fixtures/v2-conversation-key.json";
import v2MultiNodeFixture from "../fixtures/v2-multi-node.json";
import v2NodeEnvironmentFixture from "../fixtures/v2-node-environment.json";
import v2RunInputFixture from "../fixtures/v2-run-input.json";
import v2RunOutputFixture from "../fixtures/v2-run-output.json";

/** Each fixture with the current-shape document it reads as. */
const fixtures = [
  ["v1 multi-node", v1MultiNodeFixture, v2MultiNodeFixture.definitionJson],
  ["v1 wayfinder", v1WayfinderFixture, v1WayfinderFixture.definitionJson],
  ["v2 multi-node", v2MultiNodeFixture, v2MultiNodeFixture.definitionJson],
  ["v2 run input", v2RunInputFixture, v2RunInputFixture.definitionJson],
  ["v2 run output", v2RunOutputFixture, v2RunOutputFixture.definitionJson],
  [
    "v2 conversation key",
    v2ConversationKeyFixture,
    v2ConversationKeyFixture.definitionJson,
  ],
  [
    "v2 node environment",
    v2NodeEnvironmentFixture,
    v2NodeEnvironmentFixture.definitionJson,
  ],
] as const;

const versionRow = (
  schemaVersion: number,
  { definitionJson }: StoredPipelineGraphVersionColumns,
) => ({
  id: createUuidV7(),
  pipelineGraphId: createUuidV7(),
  version: 1,
  definitionJson,
  schemaVersion,
  contentHash: "hash",
  createdAt: new Date("2026-11-01T00:00:00.000Z"),
  status: "active" as const,
  builderSessionId: null,
  savedByTaskRunId: null,
  baseVersion: null,
  origin: "push",
  createdByUserId: null,
  gitCommit: null,
  gitBranch: null,
});

describe("pipeline graph version stored read", () => {
  for (const [name, fixture, expected] of fixtures) {
    concurrentTest(`reads the ${name} fixture`, () => {
      const read = readStoredPipelineDocument(fixture.schemaVersion, fixture);
      if (!read.success) throw new Error(read.reason);
      expect<object>(read.value).toEqual(expected);
    });

    concurrentTest(`the ${name} fixture still passes the SDK schema`, () => {
      expect(
        pipelineDocumentSchema.safeParse(fixture.definitionJson).success,
      ).toBe(true);
    });

    concurrentTest(`reads the ${name} fixture through the row mapper`, () => {
      const version = pipelineGraphVersionFromRow(
        versionRow(fixture.schemaVersion, fixture),
      );
      expect<object>(version.definitionJson).toEqual(expected);
    });
  }

  concurrentTest(
    "v1 → v2 adds 1 to every step node's retry maxAttempts",
    () => {
      const v1 = storedPipelineDocumentV1Schema.safeParse(
        v1MultiNodeFixture.definitionJson,
      );
      if (!v1.success) throw new Error(v1.error.message);
      expect<object>(v1.data).toEqual(v2MultiNodeFixture.definitionJson);
      const upgraded = pipelineDocumentV1ToV2({
        schemaVersion: 1,
        key: "retries",
        start: { to: "a" },
        nodes: {
          a: {
            kind: "step",
            step: "a",
            retry: [
              { on: ["Scarn.All"], maxAttempts: 0 },
              { on: ["X"], maxAttempts: 2, intervalSeconds: 5 },
            ],
          },
          b: { kind: "step", step: "b" },
          done: { kind: "succeed" },
        },
      });
      expect(upgraded.nodes).toEqual({
        a: {
          kind: "step",
          step: "a",
          retry: [
            { on: ["Scarn.All"], maxAttempts: 1 },
            { on: ["X"], maxAttempts: 3, intervalSeconds: 5 },
          ],
        },
        b: { kind: "step", step: "b" },
        done: { kind: "succeed" },
      });
    },
  );

  concurrentTest("a v2 document's retry reads as stored", () => {
    const read = readStoredPipelineDocument(2, {
      definitionJson: {
        schemaVersion: 1,
        key: "retries",
        start: { to: "a" },
        nodes: {
          a: {
            kind: "step",
            step: "a",
            retry: [{ on: ["Scarn.All"], maxAttempts: 1 }],
          },
        },
      },
    });
    if (!read.success) throw new Error(read.reason);
    expect(read.value.nodes["a"]).toHaveProperty("retry", [
      { on: ["Scarn.All"], maxAttempts: 1 },
    ]);
  });

  concurrentTest(
    "does not reapply publish rules (node id pattern, condition grammar, empty strings, enums)",
    () => {
      const read = readStoredPipelineDocument(1, {
        definitionJson: {
          schemaVersion: 1,
          key: "",
          start: { to: "has spaces", args: { "": "" } },
          nodes: {
            "has spaces": {
              kind: "step",
              step: "",
              maxTurns: -1,
              environment: { name: "Not A Name", inputs: { "bad-key": "" } },
              next: {
                match: "some-future-mode",
                routes: [],
                otherwise: { to: "wait", each: { over: "x" }, partial: true },
              },
            },
            wait: {
              kind: "wait",
              for: "webhook",
              actions: [{ key: "", label: "", body: "forbidden" }],
              next: {
                routes: [{ when: { path: "a", op: "bogus" }, to: "done" }],
              },
            },
            done: { kind: "fail", error: "" },
          },
        },
      });
      expect(read.success).toBe(true);
    },
  );

  concurrentTest("keeps keys the frozen shape doesn't name", () => {
    const read = readStoredPipelineDocument(1, {
      definitionJson: {
        ...v1WayfinderFixture.definitionJson,
        futureTopLevel: true,
        nodes: {
          ...v1WayfinderFixture.definitionJson.nodes,
          done: { kind: "succeed", futureNodeKey: 1 },
        },
      },
    });
    if (!read.success) throw new Error(read.reason);
    expect(read.value).toHaveProperty("futureTopLevel", true);
    expect(read.value.nodes["done"]).toHaveProperty("futureNodeKey", 1);
  });

  concurrentTest("rejects an unknown schema version", () => {
    const read = readStoredPipelineDocument(
      CURRENT_PIPELINE_GRAPH_VERSION_SCHEMA_VERSION + 1,
      v1WayfinderFixture,
    );
    expect(read.success).toBe(false);
  });

  concurrentTest("rejects a structurally broken document", () => {
    const read = readStoredPipelineDocument(1, {
      definitionJson: {
        schemaVersion: 1,
        key: "broken",
        start: { to: "a" },
        nodes: { a: { kind: "step" } },
      },
    });
    expect(read.success).toBe(false);
  });

  concurrentTest("the row mapper fails on an unreadable document", () => {
    expect(() =>
      pipelineGraphVersionFromRow(
        versionRow(1, { definitionJson: { kind: "automation" } }),
      ),
    ).toThrow(/unreadable/);
  });
});
